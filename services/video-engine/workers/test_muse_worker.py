"""Unit tests for the Muse worker (stdlib unittest — no pytest needed).

Run from services/video-engine/workers:
    python3 -m unittest test_muse_worker -v

Covers the Stronger Clipper round (2026-11-23):
  * visual-moment fill when speech is scarce (energy-ranked, labelled,
    non-overlapping, duration-honouring);
  * energy-ranked zero-speech fallback, and the uniform fallback only
    for a silent source;
  * per-clip failure isolation in process_job (one bad clip no longer
    fails the whole job; the job ends Ready with a note).
"""
import http.server
import json
import os
import re
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import muse_worker

try:
    # OpenCV + numpy live in the worker venv only (the engine runs
    # from it); the system python used for the ordinary suite has
    # neither. Best-frame tests skip there and run under the venv.
    import cv2 as _cv2_for_tests
    import numpy as _np_for_tests
except ImportError:  # pragma: no cover - venv-only dependency
    _cv2_for_tests = None
    _np_for_tests = None


def _words(start: float, end: float, text: str) -> list[dict]:
    """One word per second over [start, end], last word ends the sentence."""
    parts = text.split()
    n = max(1, len(parts))
    step = (end - start) / n
    out = []
    for i, word in enumerate(parts):
        out.append({"word": word, "start": start + i * step,
                    "end": start + (i + 1) * step})
    return out


def _segment(start: float, end: float, text: str) -> dict:
    return {"start": start, "end": end, "text": text,
            "words": _words(start, end, text)}


def _settings(**overrides) -> dict:
    base = {
        "platform": "tiktok",
        "aspect_ratio": "9:16",
        "clip_count": 3,
        "duration_mode": "exact",
        "duration_seconds": 30,
        "captions_enabled": True,
        "captions_language": "english",
        "on_screen_text": False,
        "job_type": "myself",
        "layout": "split",
        "content_type": "general",
    }
    base.update(overrides)
    return base


class VisualMomentTests(unittest.TestCase):
    def test_visual_moments_fill_speech_shortfall(self):
        # One 30s speech stretch in a 200s source; 3 clips requested.
        segments = [_segment(10.0, 40.0, "This is the one good story here.")]
        energy = [0.05] * 200
        for i in range(100, 111):
            energy[i] = 0.9
        for i in range(170, 181):
            energy[i] = 0.8
        clips = muse_worker.select_highlights(
            segments, 200.0, _settings(), energy, [])
        self.assertEqual(len(clips), 3)
        speech = [c for c in clips if "visual_moment" not in c["signals"]]
        visual = [c for c in clips if "visual_moment" in c["signals"]]
        self.assertEqual(len(speech), 1)
        self.assertEqual(len(visual), 2)
        # Every clip honours the exact 30s duration.
        for c in clips:
            self.assertAlmostEqual(c["duration"], 30.0, places=1)
        # Visual windows sit on the loud peaks, not on the speech window.
        centres = sorted((c["start"] + c["end"]) / 2 for c in visual)
        self.assertAlmostEqual(centres[0], 100.5, delta=3.0)
        self.assertAlmostEqual(centres[1], 170.5, delta=3.0)
        # No overlaps anywhere.
        ordered = sorted(clips, key=lambda c: c["start"])
        for a, b in zip(ordered, ordered[1:]):
            self.assertLessEqual(a["end"], b["start"])
        # Visual clips are labelled honestly, never as speech highlights.
        for c in visual:
            self.assertIn("Not a speech highlight", c["reason"])
            self.assertEqual(c["words"], 0)

    def test_zero_speech_uses_energy_peaks_not_uniform_windows(self):
        energy = [0.05] * 200
        for i in range(45, 56):
            energy[i] = 0.9
        for i in range(145, 156):
            energy[i] = 0.85
        clips = muse_worker.select_highlights(
            [], 200.0, _settings(clip_count=2), energy, [])
        self.assertEqual(len(clips), 2)
        for c in clips:
            self.assertIn("visual_moment", c["signals"])
            self.assertNotIn("no_speech_fallback", c["signals"])
        centres = sorted((c["start"] + c["end"]) / 2 for c in clips)
        # Peaks are plateaus (45–55, 145–155); ties break to the earliest
        # peak second, so windows centre on 45.5 and 145.5.
        self.assertAlmostEqual(centres[0], 45.5, delta=3.0)
        self.assertAlmostEqual(centres[1], 145.5, delta=3.0)

    def test_silent_source_still_falls_back_to_uniform_windows(self):
        clips = muse_worker.select_highlights(
            [], 200.0, _settings(clip_count=2), [0.0] * 200, [])
        self.assertEqual(len(clips), 2)
        for c in clips:
            self.assertEqual(c["signals"], ["no_speech_fallback"])
        self.assertAlmostEqual(clips[0]["start"], 0.0)
        self.assertAlmostEqual(clips[1]["start"], 30.0)

    def test_ready_note_explains_shortfall_and_failures(self):
        self.assertIsNone(muse_worker._ready_note([{}, {}, {}], 3, []))
        note = muse_worker._ready_note(
            [{"signals": ["speech_density"]},
             {"signals": ["visual_moment"]}], 3, [])
        self.assertIn("Only 2 of 3", note)
        self.assertIn("1 visual moment(s)", note)
        note = muse_worker._ready_note([{}, {}], 2, ["Clip 2 (99.5–129.5s): boom"])
        self.assertIn("1 clip(s) failed to render", note)
        self.assertIn("Clip 2", note)


class ScoreBreakdownTests(unittest.TestCase):
    """Every selected window carries a score_breakdown of the signals
    the selector actually computed for it (viral score feature 3):
    speech windows get all nine, visual-moment / any-part windows
    only energy/gameplay/stability, the uniform fallback only energy —
    never a padded or invented signal. upload_clip sends the breakdown
    as a JSON-encoded multipart field."""

    def test_speech_window_carries_full_breakdown(self):
        # Single 30s speech stretch, flat energy, no face profile: the
        # selector's own normalised values are fully determined.
        segments = [_segment(10.0, 40.0, "This is the one good story here.")]
        clips = muse_worker.select_highlights(
            segments, 200.0, _settings(clip_count=1), [0.05] * 200, [])
        self.assertEqual(len(clips), 1)
        breakdown = clips[0].get("score_breakdown")
        self.assertIsNotNone(breakdown)
        self.assertEqual(
            set(breakdown),
            {"Speech", "Coverage", "Completeness", "Silence",
             "Energy", "Gameplay", "Stability", "Hook", "Peaks"})
        for value in breakdown.values():
            self.assertIsInstance(value, int)
            self.assertGreaterEqual(value, 0)
            self.assertLessEqual(value, 100)
        # Exact values, straight from the selector: the lone candidate
        # is the densest (Speech 100); the window is trimmed to the
        # exact 30s target mid-thought (Completeness 40); speech
        # covers 29.5 of the 30s (Coverage 98); both silence gaps are
        # long (Silence 100); flat energy is the max (Energy 100);
        # no face profile means neutral gameplay/stability (50 each);
        # the lone candidate is its own best opening (Hook 80 — Batch
        # 15: the hook term is now density 0.4 + energy 0.4 +
        # question 0.1 + face 0.1, and this opening has no question
        # and no face, so it caps at 80); flat energy means every
        # second is >= 70% of the max, so every second in the window
        # is a peak (Peaks 100).
        self.assertEqual(breakdown, {
            "Speech": 100, "Coverage": 98, "Completeness": 40,
            "Silence": 100, "Energy": 100, "Gameplay": 50, "Stability": 50,
            "Hook": 80, "Peaks": 100,
        })

    def test_visual_moment_window_carries_only_visual_signals(self):
        segments = [_segment(10.0, 40.0, "This is the one good story here.")]
        energy = [0.05] * 200
        for i in range(100, 111):
            energy[i] = 0.9
        for i in range(170, 181):
            energy[i] = 0.8
        clips = muse_worker.select_highlights(
            segments, 200.0, _settings(), energy, [])
        self.assertEqual(len(clips), 3)
        speech = [c for c in clips if "visual_moment" not in c["signals"]]
        visual = [c for c in clips if "visual_moment" in c["signals"]]
        self.assertEqual(len(speech), 1)
        self.assertEqual(len(visual), 2)
        # The speech window still carries all nine signals.
        self.assertEqual(
            set(speech[0]["score_breakdown"]),
            {"Speech", "Coverage", "Completeness", "Silence",
             "Energy", "Gameplay", "Stability", "Hook", "Peaks"})
        # Visual moments carry ONLY what was computed for them — no
        # speech signals, never padded with fabricated values.
        for c in visual:
            breakdown = c.get("score_breakdown")
            self.assertIsNotNone(breakdown)
            self.assertEqual(set(breakdown), {"Energy", "Gameplay", "Stability"})
            for key in ("Speech", "Coverage", "Completeness", "Silence"):
                self.assertNotIn(key, breakdown)
            for value in breakdown.values():
                self.assertIsInstance(value, int)
                self.assertGreaterEqual(value, 0)
                self.assertLessEqual(value, 100)

    def test_any_part_and_uniform_windows_carry_only_computed_signals(self):
        # fill_any on a silent source: any-part windows score on
        # energy/gameplay/stability only.
        clips = muse_worker.select_highlights(
            [], 200.0,
            _settings(clip_count=2, selection_mode="fill_any"),
            [0.0] * 200, [])
        self.assertEqual(len(clips), 2)
        for c in clips:
            self.assertEqual(c["signals"], ["any_part"])
            self.assertEqual(
                set(c["score_breakdown"]), {"Energy", "Gameplay", "Stability"})
        # Silent source, interesting_only: the uniform fallback
        # computed energy only, so its breakdown is Energy alone.
        clips = muse_worker.select_highlights(
            [], 200.0, _settings(clip_count=2), [0.0] * 200, [])
        self.assertEqual(len(clips), 2)
        for c in clips:
            self.assertEqual(c["signals"], ["no_speech_fallback"])
            self.assertEqual(set(c["score_breakdown"]), {"Energy"})
            self.assertEqual(c["score_breakdown"]["Energy"], 0)

    def test_upload_clip_sends_json_encoded_score_breakdown(self):
        captured = {}

        class FakeResp:
            status_code = 201
            text = "{}"

            def json(self):
                return {"clip": {"id": 7}}

        class FakeRequests:
            def request(self, method, url, headers=None, **kwargs):
                captured["method"] = method
                captured["url"] = url
                captured["data"] = kwargs.get("data")
                captured["files"] = kwargs.get("files")
                return FakeResp()

        api = muse_worker.JobApi("test-key")
        api._requests = FakeRequests()
        breakdown = {"Speech": 100, "Coverage": 98, "Energy": 50}
        with tempfile.TemporaryDirectory() as tmp:
            clip_path = Path(tmp) / "clip_01.mp4"
            clip_path.write_bytes(b"fake mp4")
            api.upload_clip(1, clip_path, {
                "title": "Clip 1",
                "score": 0.75,
                "score_breakdown": breakdown,
            })
        self.assertEqual(captured["method"], "POST")
        self.assertTrue(captured["url"].endswith("/muse/jobs/1/clips"))
        data = captured["data"]
        # The field is a JSON-encoded object, not a Python repr.
        self.assertIsInstance(data["score_breakdown"], str)
        self.assertEqual(data["score_breakdown"], json.dumps(breakdown))
        self.assertEqual(json.loads(data["score_breakdown"]), breakdown)
        # Other fields still travel as plain strings.
        self.assertEqual(data["title"], "Clip 1")
        self.assertEqual(data["score"], "0.75")

    def test_upload_clip_omits_score_breakdown_when_absent(self):
        captured = {}

        class FakeResp:
            status_code = 201
            text = "{}"

            def json(self):
                return {"clip": {"id": 7}}

        class FakeRequests:
            def request(self, method, url, headers=None, **kwargs):
                captured["data"] = kwargs.get("data")
                return FakeResp()

        api = muse_worker.JobApi("test-key")
        api._requests = FakeRequests()
        with tempfile.TemporaryDirectory() as tmp:
            clip_path = Path(tmp) / "clip_01.mp4"
            clip_path.write_bytes(b"fake mp4")
            # No breakdown key at all: no field is sent.
            api.upload_clip(1, clip_path, {"title": "Clip 1"})
            self.assertNotIn("score_breakdown", captured["data"])
            # An empty breakdown is likewise skipped, never "{}".
            api.upload_clip(1, clip_path, {"title": "Clip 1",
                                            "score_breakdown": {}})
            self.assertNotIn("score_breakdown", captured["data"])


class FakeApi:
    """Minimal stand-in for JobApi: records status changes + uploads."""

    def __init__(self, job):
        self.job = job
        self.statuses = []
        self.uploads = []
        # Brand-asset fixtures: download URL -> local file to copy.
        self.brand_files = {}

    def get_job(self, job_id):
        return dict(self.job)

    def set_status(self, job_id, status, error_reason=None, stage=None,
                   progress=None, note=None, **kwargs):
        self.statuses.append({"status": status, "note": note, "stage": stage,
                              **kwargs})
        return {"id": job_id, "status": status}

    def download_brand_asset(self, url, dest):
        Path(dest).write_bytes(Path(self.brand_files[url]).read_bytes())
        return dest

    def get_stock_key(self, job_id):
        # No Pexels key configured in the fake — the honest default.
        return False, None

    def get_voice_clone_key(self, job_id):
        # No voice-clone key configured in the fake — the honest default.
        return False, None

    def get_avatar(self, job_id):
        # No avatar configured in the fake — the honest default.
        return {"avatar": None, "configured": False, "api_key": ""}

    def upload_clip(self, job_id, clip_path, fields, thumbnail=None,
                    candidates=None):
        self.uploads.append(fields)
        self.upload_candidates = getattr(self, "upload_candidates", [])
        self.upload_candidates.append(list(candidates or []))
        return {"id": len(self.uploads)}

    def delete_clips(self, job_id):
        return 0

    def download_source(self, job_id, dest):
        return dest


class ProcessJobIsolationTests(unittest.TestCase):
    def test_one_failed_clip_does_not_fail_the_job(self):
        job = {"id": 99, "state": "queued", "stale": False,
               "settings": _settings()}
        api = FakeApi(job)
        segments = [
            _segment(10.0, 40.0, "First good story here."),
            _segment(100.0, 130.0, "Second good story here."),
        ]
        energy = [0.05] * 200
        for i in range(170, 181):
            energy[i] = 0.9
        calls = {"rendered": 0}

        def fake_extract_audio(source, wav_path):
            # process_job stats the WAV to check it spans the video:
            # write a 200s 16kHz mono 16-bit file (44-byte header + data).
            Path(wav_path).write_bytes(b"\x00" * (44 + 200 * 32000))

        def fake_render_clip(source, clip, settings, segs, out_path,
                             source_info, job_dir, music_bed_path=None):
            calls["rendered"] += 1
            # The middle clip (the 100s speech window) fails to render.
            if abs(clip["start"] - 99.5) < 1.0:
                raise RuntimeError("ffmpeg crashed on this window")
            Path(out_path).write_bytes(b"fake mp4")

        with mock.patch.object(muse_worker, "acquire_source",
                               return_value=(Path("/tmp/fake-source.mp4"), "stubbed")), \
            mock.patch.object(muse_worker, "probe_summary",
                              return_value={"duration": 200.0, "width": 576,
                                            "height": 1280, "video_codec": "h264",
                                            "has_audio": True}), \
            mock.patch.object(muse_worker, "extract_audio",
                              side_effect=fake_extract_audio), \
            mock.patch.object(muse_worker, "transcribe", return_value=segments), \
            mock.patch.object(muse_worker, "wav_rms_profile", return_value=energy), \
            mock.patch.object(muse_worker, "face_profile", return_value=[]), \
            mock.patch.object(muse_worker, "render_clip", side_effect=fake_render_clip), \
            mock.patch.object(muse_worker, "validate_clip",
                              return_value={"duration": 30.0, "width": 1080,
                                            "height": 1920, "size_bytes": 1234}), \
            mock.patch.object(muse_worker, "extract_thumbnail", return_value=None):
            muse_worker.process_job(api, job)

        # 3 windows selected (2 speech + 1 visual), 1 failed to render.
        self.assertEqual(calls["rendered"], 3)
        self.assertEqual(len(api.uploads), 2)
        # Both uploaded clips carry their window's breakdown as a dict:
        # the speech window has all nine signals (Batch 9 ranking v2
        # added Peaks), the visual moment only the three visual ones —
        # the call site passes it through.
        self.assertEqual(
            set(api.uploads[0]["score_breakdown"]),
            {"Speech", "Coverage", "Completeness", "Silence",
             "Energy", "Gameplay", "Stability", "Hook", "Peaks"})
        self.assertEqual(
            set(api.uploads[1]["score_breakdown"]),
            {"Energy", "Gameplay", "Stability"})
        # The job still ends Ready — with the failure in its note.
        ready = [s for s in api.statuses if s["status"] == "Ready"]
        self.assertEqual(len(ready), 1)
        self.assertIn("1 clip(s) failed to render", ready[0]["note"])
        self.assertIn("99.5", ready[0]["note"])


class ListRerendersTests(unittest.TestCase):
    """A 404 on /muse/rerenders means the backend predates the re-render
    routes (live is still on 72694ce) — the worker must treat it as
    'no re-renders', not crash the whole poll run."""

    def _api_with_status(self, status, body=None):
        class FakeResp:
            status_code = status
            text = body if body is not None else "{}"

            def json(self):
                import json
                return json.loads(self.text)

        class FakeRequests:
            def request(self, method, url, headers=None, **kwargs):
                return FakeResp()

        api = muse_worker.JobApi("test-key")
        api._requests = FakeRequests()
        return api

    def test_404_returns_empty_list(self):
        api = self._api_with_status(
            404, '{"message": "The route api/v1/muse/rerenders could not be found."}')
        self.assertEqual(api.list_rerenders(), [])

    def test_200_returns_the_list(self):
        api = self._api_with_status(
            200, '{"rerenders": [{"id": 7, "clip_id": 38}]}')
        self.assertEqual(api.list_rerenders(), [{"id": 7, "clip_id": 38}])

    def test_500_still_raises(self):
        api = self._api_with_status(500, '{"message": "boom"}')
        with self.assertRaises(RuntimeError):
            api.list_rerenders()


class LayoutChainsTests(unittest.TestCase):
    """New layouts (2026-11-23): pip_facecam, blur_fill, streamer_full —
    all 9:16-only like split, with honest fallbacks. The face box is
    injected, so no ffmpeg/OpenCV runs here."""

    SRC = Path("no-such-file.mp4")  # never read: face detection is injected
    BOX = (0.20, 0.30, 0.05, 0.08)  # small inset face, left of centre

    def _chains(self, layout, ratio="9:16", face_box=BOX, sw=576, sh=1280):
        return muse_worker.build_layout_chains(
            self.SRC, sw, sh, 1080, 1920, ratio, layout, 10.0, 30.0,
            face_box=face_box)

    def _joined(self, *args, **kwargs):
        return ";".join(self._chains(*args, **kwargs))

    def test_split_unchanged_with_face(self):
        joined = self._joined("split")
        self.assertIn("vstack", joined)
        self.assertIn("scale=1080:864", joined)
        self.assertIn("scale=1080:1056", joined)

    def test_split_without_face_uses_top_45_fallback(self):
        self.assertIn("crop=iw:ih*0.45:0:0",
                      self._joined("split", face_box=None))

    def test_pip_facecam_overlays_inset_top_right(self):
        joined = self._joined("pip_facecam")
        self.assertIn("scale=360:288", joined)
        self.assertIn("drawbox=", joined)
        self.assertIn("overlay=696:24", joined)

    def test_pip_facecam_without_face_falls_back_to_centre_crop(self):
        joined = self._joined("pip_facecam", face_box=None)
        self.assertNotIn("overlay=", joined)
        self.assertIn("crop=iw:iw/0.562500", joined)

    def test_blur_fill_uses_blurred_background(self):
        joined = self._joined("blur_fill")
        self.assertIn("gblur=sigma=40", joined)
        self.assertIn("overlay=(W-w)/2:(H-h)/2", joined)

    def test_streamer_full_cover_scales_the_inset(self):
        joined = self._joined("streamer_full")
        self.assertIn("force_original_aspect_ratio=increase,crop=1080:1920",
                      joined)
        self.assertNotIn("vstack", joined)

    def test_streamer_full_without_face_uses_top_45_fallback(self):
        self.assertIn("crop=iw:ih*0.45:0:0",
                      self._joined("streamer_full", face_box=None))

    def test_unknown_layout_falls_back_to_centre_crop(self):
        joined = self._joined("something_new")
        self.assertNotIn("vstack", joined)
        self.assertNotIn("overlay=", joined)
        self.assertIn("crop=iw:iw/0.562500", joined)

    def test_split_at_16_9_falls_back_to_centre_crop(self):
        joined = self._joined("split", ratio="16:9")
        self.assertNotIn("vstack", joined)

    # Batch 9 (2026-11-25): five new layouts — gradient_fill, stacked,
    # letterbox, face_closeup, framed. (Batch 13: the agnostic ones now
    # render on every ratio; only the portrait compositions stay
    # 9:16/4:5 — see Batch13LayoutRatioTests.)
    def test_gradient_fill_uses_gradient_background_not_blur(self):
        joined = self._joined("gradient_fill")
        self.assertIn("gradients=size=1080x1920", joined)
        self.assertIn("c0=1e1b4b", joined)
        self.assertIn("c2=db2777", joined)
        self.assertIn("overlay=(W-w)/2:(H-h)/2", joined)
        self.assertNotIn("gblur=", joined)

    def test_gradient_fill_at_16_9_renders_at_target_size(self):
        # Batch 13: gradient_fill is canvas-agnostic — it renders on
        # 16:9 now (the old 9:16-only fallback is gone).
        chains = muse_worker.build_layout_chains(
            self.SRC, 1280, 720, 1920, 1080, "16:9", "gradient_fill",
            10.0, 30.0, face_box=self.BOX)
        joined = ";".join(chains)
        self.assertIn("gradients=size=1920x1080", joined)
        self.assertNotIn("gblur=", joined)

    def test_stacked_video_top_dark_panel_below(self):
        joined = self._joined("stacked")
        self.assertIn("scale=1080:1248", joined)
        self.assertIn("pad=1080:1920:0:0:color=0x0f172a", joined)

    def test_letterbox_black_bars_top_and_bottom(self):
        joined = self._joined("letterbox")
        self.assertIn("scale=1080:-2", joined)
        self.assertIn("pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black",
                      joined)

    def test_face_closeup_tight_crop_around_face(self):
        # Default BOX (0.20, 0.30, 0.05, 0.08) at 576x1280: the 25%
        # floor wins over 2.2x the face width -> 144x256 at (43, 256).
        self.assertIn("crop=144:256:43:256",
                      self._joined("face_closeup"))

    def test_face_closeup_crop_is_2_2x_face_width(self):
        # Big face (0.20 of a 1920-wide square source): 844px wide,
        # 1500px tall, centred on the face — the 2.2x factor pinned.
        joined = self._joined("face_closeup",
                              face_box=(0.5, 0.5, 0.20, 0.10),
                              sw=1920, sh=1920)
        self.assertIn("crop=844:1500:538:210", joined)

    def test_face_closeup_without_face_falls_back_to_centre_crop(self):
        joined = self._joined("face_closeup", face_box=None)
        self.assertIn("crop=iw:iw/0.562500", joined)

    def test_face_closeup_follows_the_trajectory_when_tracked(self):
        track = [(10.0, 0.5, 0.5, 0.20, 0.10),
                 (20.0, 0.5, 0.5, 0.20, 0.10)]
        chains = muse_worker.build_layout_chains(
            self.SRC, 1920, 1920, 1080, 1920, "9:16", "face_closeup",
            10.0, 30.0, face_box=(0.5, 0.5, 0.20, 0.10),
            face_track=track, face_tracking=True)
        joined = ";".join(chains)
        self.assertIn("crop=844:1500:", joined)
        self.assertIn("if(lt(t,", joined)

    def test_framed_insets_video_with_border(self):
        joined = self._joined("framed")
        self.assertIn("scale=1020:1813", joined)
        self.assertIn("pad=1080:1920:30:53:color=0x0f172a", joined)
        self.assertIn("drawbox=x=27:y=50:w=1026:h=1819", joined)


class LayoutRenderTests(unittest.TestCase):
    """One real ffmpeg render proves the new filter graphs actually run
    (a typo in a filter name only fails at render time)."""

    def test_blur_fill_renders_a_real_clip(self):
        demo = (Path(__file__).resolve().parents[3]
                / "demo" / "demo-source-3min.mp4")
        if not demo.exists():
            self.skipTest(f"demo source missing: {demo}")
        info = muse_worker.probe_summary(demo)
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            out = tmp / "blur.mp4"
            settings = _settings(layout="blur_fill", captions_enabled=False)
            muse_worker.render_clip(demo, {"start": 10.0, "end": 15.0},
                                    settings, [], out, info, tmp)
            self.assertTrue(out.exists())
            self.assertGreater(out.stat().st_size, 0)
            rendered = muse_worker.probe_summary(out)
            self.assertEqual((rendered["width"], rendered["height"]),
                             (1080, 1920))
            self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.5)


class NewLayoutsRenderBatch9Tests(unittest.TestCase):
    """Batch 9 (2026-11-25): the five new layouts render real clips at
    1080x1920, and the pixels prove the composition (gradient top,
    dark stacked panel, black letterbox bars, dark frame + border) —
    not just that ffmpeg accepted the filter string."""

    DEMO = (Path(__file__).resolve().parents[3]
            / "demo" / "demo-source-3min.mp4")

    def _render(self, layout, tmp):
        info = muse_worker.probe_summary(self.DEMO)
        out = tmp / f"{layout}.mp4"
        settings = _settings(layout=layout, captions_enabled=False)
        muse_worker.render_clip(self.DEMO, {"start": 10.0, "end": 15.0},
                                settings, [], out, info, tmp)
        self.assertTrue(out.exists(), f"{layout}: no output file")
        rendered = muse_worker.probe_summary(out)
        self.assertEqual((rendered["width"], rendered["height"]),
                         (1080, 1920), f"{layout}: wrong output size")
        self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.5,
                               msg=f"{layout}: wrong duration")
        return out

    @staticmethod
    def _pixels(clip_path, tmp, at=2.0):
        from PIL import Image
        frame = tmp / "frame.png"
        proc = subprocess.run(
            [muse_worker.FFMPEG, "-y", "-v", "error",
             "-ss", str(at), "-i", str(clip_path),
             "-frames:v", "1", str(frame)],
            capture_output=True, timeout=120)
        assert proc.returncode == 0, proc.stderr.decode()[:500]
        with Image.open(frame) as im:
            return im.convert("RGB").load()

    @staticmethod
    def _near(px, rgb, tol=12):
        return all(abs(a - b) <= tol for a, b in zip(px, rgb))

    def test_new_layouts_render_with_correct_pixels(self):
        if not self.DEMO.exists():
            self.skipTest(f"demo source missing: {self.DEMO}")
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            # letterbox: black bars top + bottom, video in the middle.
            px = self._pixels(self._render("letterbox", tmp), tmp)
            self.assertTrue(self._near(px[540, 100], (0, 0, 0)),
                            f"letterbox top bar not black: {px[540, 100]}")
            self.assertTrue(self._near(px[540, 1820], (0, 0, 0)),
                            f"letterbox bottom bar not black: {px[540, 1820]}")
            self.assertGreater(sum(px[540, 960]), 30,
                               "letterbox centre looks black — no video?")
            # stacked: dark slate panel below the video.
            px = self._pixels(self._render("stacked", tmp), tmp)
            self.assertTrue(self._near(px[540, 1800], (15, 23, 42)),
                            f"stacked panel not slate: {px[540, 1800]}")
            # gradient_fill: smooth Aurora gradient behind the video.
            # The `gradients` source ANIMATES (its line rotates; the
            # filter has no static mode), so the top colour cycles
            # with the phase — it is blue-dominant only at some
            # phases, and the two ends even coincide when the line
            # goes horizontal. Asserting "top is navy at t=2.0" is
            # therefore flaky by construction (it failed 2 of 3 full
            # suite runs; the top pixel differs between identical
            # renders). What is stable, and what this test proves:
            # the bottom stays fuchsia (red-dominant) and the frame
            # stays lit at every sampled time, and the ends differ
            # at (at least) one sampled time — a real gradient, not
            # a flat fill.
            clip = self._render("gradient_fill", tmp)
            ends_differ = False
            for at in (0.5, 2.0):
                px = self._pixels(clip, tmp, at=at)
                top, bottom = px[540, 100], px[540, 1800]
                self.assertGreater(sum(top), 60,
                                   f"gradient top too dark at t={at}: {top}")
                self.assertGreater(bottom[0], bottom[2],
                                   f"gradient bottom not red-dominant at t={at}: {bottom}")
                ends_differ = ends_differ or top != bottom
            self.assertTrue(ends_differ, "gradient ends identical at both sampled times")
            # framed: dark slate margin + thin bright border around
            # the video rect (border at x=27..31, video starts x=30).
            px = self._pixels(self._render("framed", tmp), tmp)
            self.assertTrue(self._near(px[540, 10], (15, 23, 42)),
                            f"framed margin not slate: {px[540, 10]}")
            self.assertGreater(sum(px[29, 960]), 400,
                               f"framed border not bright: {px[29, 960]}")
            # face_closeup: renders (falls back to centre crop when
            # the demo window has no detectable face — the chain test
            # above proves the tight crop with an injected box).
            self._render("face_closeup", tmp)


class EngineVersionsTests(unittest.TestCase):
    """The worker reports its own ffmpeg/ffprobe versions with every
    status update (audit 2026-11-24): the hosted site has no engine
    URL to probe, so this is how the dashboards learn the versions."""

    def test_versions_are_first_lines_of_version_output(self):
        versions = muse_worker.engine_versions()
        self.assertTrue(
            (versions["ffmpeg"] or "").startswith("ffmpeg version"),
            f"unexpected ffmpeg version: {versions['ffmpeg']!r}",
        )
        self.assertTrue(
            (versions["ffprobe"] or "").startswith("ffprobe version"),
            f"unexpected ffprobe version: {versions['ffprobe']!r}",
        )

    def test_set_status_carries_engine_versions(self):
        captured = {}

        class FakeResp:
            status_code = 200
            text = "{}"

            def json(self):
                return {}

        class FakeRequests:
            def request(self, method, url, headers=None, **kwargs):
                captured["payload"] = kwargs.get("json")
                return FakeResp()

        api = muse_worker.JobApi("test-key")
        api._requests = FakeRequests()
        api.set_status(1, "Processing", stage="rendering", progress=60)
        payload = captured["payload"]
        self.assertEqual(payload["status"], "Processing")
        self.assertIn("engine_versions", payload)
        self.assertTrue(
            (payload["engine_versions"]["ffmpeg"] or "").startswith("ffmpeg version")
        )
        self.assertTrue(
            (payload["engine_versions"]["ffprobe"] or "").startswith("ffprobe version")
        )


class SelectionModeTests(unittest.TestCase):
    def test_interesting_only_returns_nothing_when_speech_unusable_and_silent(self):
        # One 5s speech stretch, maximum mode with a 20s floor: no
        # window can meet the bounds, and silent energy gives no
        # visual moments — the honest shortfall is zero clips.
        segments = [_segment(190.0, 195.0, "short line here")]
        clips = muse_worker.select_highlights(
            segments, 200.0,
            _settings(clip_count=2, duration_mode="maximum",
                      duration_seconds=30, duration_min_seconds=20,
                      duration_max_seconds=30),
            [0.0] * 200, [])
        self.assertEqual(len(clips), 0)

    def test_fill_any_fills_when_speech_unusable_and_silent(self):
        # Same fixture, fill_any: the even grid fills the count.
        segments = [_segment(190.0, 195.0, "short line here")]
        clips = muse_worker.select_highlights(
            segments, 200.0,
            _settings(clip_count=2, duration_mode="maximum",
                      duration_seconds=30, duration_min_seconds=20,
                      duration_max_seconds=30, selection_mode="fill_any"),
            [0.0] * 200, [])
        self.assertEqual(len(clips), 2)
        for c in clips:
            self.assertEqual(c["signals"], ["any_part"])
            self.assertAlmostEqual(c["duration"], 30.0, places=1)
            self.assertTrue(c["reason"].endswith("Any part — not a highlight."))
        ordered = sorted(clips, key=lambda c: c["start"])
        for a, b in zip(ordered, ordered[1:]):
            self.assertLessEqual(a["end"], b["start"])

    def test_fill_any_zero_speech_silent_source_uses_any_part_not_uniform(self):
        clips = muse_worker.select_highlights(
            [], 200.0,
            _settings(clip_count=2, selection_mode="fill_any"),
            [0.0] * 200, [])
        self.assertEqual(len(clips), 2)
        for c in clips:
            self.assertEqual(c["signals"], ["any_part"])
            self.assertNotIn("no_speech_fallback", c["signals"])

    def test_fill_any_delivers_what_fits_when_source_too_short(self):
        # 100s source, 5x30s requested: only 3 full windows fit.
        clips = muse_worker.select_highlights(
            [], 100.0,
            _settings(clip_count=5, selection_mode="fill_any"),
            [0.0] * 100, [])
        self.assertEqual(len(clips), 3)
        for c in clips:
            self.assertAlmostEqual(c["duration"], 30.0, places=1)
            self.assertEqual(c["signals"], ["any_part"])
        ordered = sorted(clips, key=lambda c: c["start"])
        for a, b in zip(ordered, ordered[1:]):
            self.assertLessEqual(a["end"], b["start"])
        note = muse_worker._ready_note(clips, 5, [])
        self.assertIn("Only 3 of 5", note)
        self.assertIn("3 any-part window(s)", note)

    def test_fill_any_honours_minimum_mode_bounds(self):
        clips = muse_worker.select_highlights(
            [], 200.0,
            _settings(clip_count=3, duration_mode="minimum",
                      duration_seconds=20, duration_min_seconds=20,
                      duration_max_seconds=45, selection_mode="fill_any"),
            [0.0] * 200, [])
        self.assertEqual(len(clips), 3)
        for c in clips:
            self.assertGreaterEqual(c["duration"], 20.0 - 0.6)
            self.assertLessEqual(c["duration"], 45.0 + 0.6)

    def test_fill_any_honours_min_max_mode_bounds(self):
        # Min/Max (10–45s, midpoint 30s): fill_any windows land in
        # the range, never below the floor or past the ceiling.
        clips = muse_worker.select_highlights(
            [], 200.0,
            _settings(clip_count=3, duration_mode="min_max",
                      duration_seconds=30, duration_min_seconds=10,
                      duration_max_seconds=45, selection_mode="fill_any"),
            [0.0] * 200, [])
        self.assertEqual(len(clips), 3)
        for c in clips:
            self.assertGreaterEqual(c["duration"], 10.0 - 0.6)
            self.assertLessEqual(c["duration"], 45.0 + 0.6)

    def test_min_max_short_speech_yields_no_clips(self):
        # Only a 5s speech stretch for a 20–45s Min/Max job: no
        # speech window can meet the floor, and the flat energy
        # profile yields no visual moments either.
        segments = [_segment(190.0, 195.0, "short line here")]
        settings = _settings(clip_count=2, duration_mode="min_max",
                             duration_seconds=30, duration_min_seconds=20,
                             duration_max_seconds=45)
        clips = muse_worker.select_highlights(
            segments, 200.0, settings, [0.0] * 200, [])
        self.assertEqual(len(clips), 0)

    def test_selection_mode_defaults_to_interesting_only(self):
        # No selection_mode key at all: same behaviour as explicit
        # interesting_only (zero clips on the unusable-speech fixture).
        segments = [_segment(190.0, 195.0, "short line here")]
        settings = _settings(clip_count=2, duration_mode="maximum",
                             duration_seconds=30, duration_min_seconds=20,
                             duration_max_seconds=30)
        self.assertNotIn("selection_mode", settings)
        clips = muse_worker.select_highlights(
            segments, 200.0, settings, [0.0] * 200, [])
        self.assertEqual(len(clips), 0)


class OnScreenTextTests(unittest.TestCase):
    def _clip(self):
        return {"start": 10.0, "end": 40.0}

    def _segs(self):
        return [
            _segment(10.0, 20.0, "we climb to the highest point of the tower"),
            _segment(22.0, 30.0, "the tower view is insane guys"),
        ]

    def test_campaign_text_verbatim_wins(self):
        settings = {"campaign_requirements":
                    "Tone: hype.\nOn-screen text: WIN THE PS5 TODAY\nAvoid: spoilers",
                    "notes": ""}
        self.assertEqual(
            muse_worker.derive_on_screen_text(self._clip(), self._segs(), settings),
            "WIN THE PS5 TODAY")

    def test_ost_marker_in_notes(self):
        settings = {"campaign_requirements": "",
                    "notes": "OST: biggest drop ever\nSome other line."}
        self.assertEqual(
            muse_worker.derive_on_screen_text(self._clip(), self._segs(), settings),
            "biggest drop ever")

    def test_quoted_string_used(self):
        settings = {"campaign_requirements": "",
                    "notes": 'The brief says "climb the tower" for the hook.'}
        self.assertEqual(
            muse_worker.derive_on_screen_text(self._clip(), self._segs(), settings),
            "climb the tower")

    def test_campaign_beats_notes(self):
        settings = {"campaign_requirements": "On-screen text: FROM THE BRIEF",
                    "notes": "On-screen text: FROM THE NOTES"}
        self.assertEqual(
            muse_worker.derive_on_screen_text(self._clip(), self._segs(), settings),
            "FROM THE BRIEF")

    def test_transcript_headline_from_emphatic_word(self):
        # Batch 6 (2026-11-25): the phrase chunker now breaks at real
        # phrase boundaries instead of a hard 4-word cap, so the
        # scorer sees the natural phrases — "we climb to the highest
        # point" / "of the tower" / "the tower view is insane guys" —
        # and picks the last one (emphasis word "insane", most distinct
        # content words). The old expectation, "HIGHEST POINT OF THE
        # TOWER", was a 4-word-cap artefact: the cap split "highest
        # point of the tower" into "highest point of the" + "tower",
        # and the <3-word extension rule glued them back together.
        # The new headline is a complete real phrase from the
        # transcript, still within the 6-word / 60-char limits.
        # Batch 9: the winning phrase "the tower view is insane
        # guys" starts on the stopword "the", so the edge is trimmed
        # — a headline never starts on a stopword.
        headline = muse_worker.derive_on_screen_text(self._clip(), self._segs(), {})
        self.assertEqual(headline, "TOWER VIEW IS INSANE GUYS")
        self.assertLessEqual(len(headline.split()), 6)
        self.assertLessEqual(len(headline), 60)

    def test_silent_window_gets_no_headline(self):
        self.assertIsNone(
            muse_worker.derive_on_screen_text(self._clip(), [], {}))

    def test_headline_capped_at_60_chars(self):
        long_text = "On-screen text: " + "W" * 80
        settings = {"campaign_requirements": long_text, "notes": ""}
        headline = muse_worker.derive_on_screen_text(self._clip(), self._segs(), settings)
        self.assertIsNotNone(headline)
        self.assertLessEqual(len(headline), 60)

    def test_write_headline_ass(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "headline.ass"
            self.assertTrue(
                muse_worker.write_headline_ass("WIN THE PS5 TODAY", 30.0, path, 1080, 1920))
            text = path.read_text()
            self.assertIn("Style: Headline,", text)
            self.assertIn("WIN THE PS5 TODAY", text)
            self.assertIn("0:00:00.00,0:00:04.00,Headline,", text)
            # Top-centre (alignment 8), near the top — clear of the
            # split divider captions at y=864.
            self.assertIn(",8,40,40,120,1", text)


class CaptionStyleTests(unittest.TestCase):
    def test_new_styles_in_dict(self):
        self.assertIn("kinetic", muse_worker.CAPTION_STYLES)
        self.assertIn("glow_pop", muse_worker.CAPTION_STYLES)
        # Batch 3 (2026-11-25) adds five more (word_zoom, word_fade,
        # highlight_sweep, bounce_in, glitch_pop); Batch 6 (2026-11-25)
        # adds three platform styles (tiktok_bold, reels_clean,
        # shorts_minimal).
        self.assertEqual(len(muse_worker.CAPTION_STYLES), 25)

    def test_write_clip_ass_kinetic(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "kinetic.ass"
            segments = [_segment(10.0, 20.0, "we climb to the highest point")]
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 10.0, 40.0, "kinetic", path, 864, 1080, 1920, "split"))
            text = path.read_text()
            self.assertIn("Style: Kinetic,", text)
            self.assertIn("\\move(", text)

    def test_write_clip_ass_glow_pop(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "glow.ass"
            segments = [_segment(10.0, 20.0, "we climb to the highest point")]
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 10.0, 40.0, "glow_pop", path, 864, 1080, 1920, "split"))
            text = path.read_text()
            self.assertIn("Style: GlowPop,", text)
            self.assertIn("\\fscx0\\fscy0", text)


class ExactDurationTests(unittest.TestCase):
    """Exact mode must land on target (Job #8, 2026-11-24): a 20.59s
    natural span used to pass selection — inside the old 0.6s
    tolerance — and the render's container duration runs a hair past
    -t, so it then failed validation at the 0.6s boundary and the
    clip was skipped (20.60s vs exact 20s)."""

    def test_exact_mode_trims_overshoot_inside_tolerance_to_target(self):
        # One sentence grouping spans 20.595s — inside the old
        # tolerance, so the old code kept it and the render failed.
        segments = [_segment(10.0, 29.595, "This is a long story here now.")]
        clips = muse_worker.select_highlights(
            segments, 200.0, _settings(duration_seconds=20, clip_count=1),
            [0.05] * 200, [])
        self.assertEqual(len(clips), 1)
        self.assertEqual(clips[0]["duration"], 20.0)
        self.assertEqual(clips[0]["start"], 9.5)
        self.assertEqual(clips[0]["end"], 29.5)

    def test_exact_mode_extends_short_window_to_target(self):
        segments = [_segment(10.0, 28.0, "Short story here now.")]
        clips = muse_worker.select_highlights(
            segments, 200.0, _settings(duration_seconds=20, clip_count=1),
            [0.05] * 200, [])
        self.assertEqual(len(clips), 1)
        self.assertEqual(clips[0]["duration"], 20.0)

    def test_exact_mode_render_validates_on_target(self):
        # Full chain on the Job #8 shape: exact 20s, split layout, a
        # 20.595s natural span. The selected window must render to
        # 20.0s and validate — on the old code the window stayed
        # 20.595s and the render failed validation.
        demo = (Path(__file__).resolve().parents[3]
                / "demo" / "demo-source-3min.mp4")
        if not demo.exists():
            self.skipTest(f"demo source missing: {demo}")
        segments = [_segment(10.0, 29.595, "This is a long story here now.")]
        settings = _settings(duration_seconds=20, clip_count=1,
                             layout="split", captions_enabled=False)
        clips = muse_worker.select_highlights(
            segments, 200.0, settings, [0.05] * 200, [])
        self.assertEqual(len(clips), 1)
        self.assertEqual(clips[0]["duration"], 20.0)
        info = muse_worker.probe_summary(demo)
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            out = tmp / "exact20.mp4"
            muse_worker.render_clip(demo, clips[0], settings, segments,
                                    out, info, tmp)
            validated = muse_worker.validate_clip(
                out, {"settings": settings}, info)
            self.assertAlmostEqual(validated["duration"], 20.0, delta=0.1)

    def test_validate_exact_boundary_float_noise_passes(self):
        # A container duration of exactly target + 0.6s must not fail
        # on float noise (20.6 - 20 == 0.6000000000000014 in binary).
        with mock.patch.object(
                muse_worker, "probe_summary",
                return_value={"duration": 20.6, "width": 1080, "height": 1920,
                              "has_audio": True, "size_bytes": 1000}):
            info = muse_worker.validate_clip(
                Path("clip.mp4"),
                {"settings": _settings(duration_seconds=20)},
                {"has_audio": True})
        self.assertAlmostEqual(info["duration"], 20.6)


class BrandAssetsTests(unittest.TestCase):
    """Intro/outro brand assets (2026-11-25): jobs whose owner set an
    intro/outro get [intro?] + clip + [outro?] via the concat filter,
    normalised to the rendered clip's canvas and 48kHz stereo audio.
    A bad asset, a failed concat, or no assets at all never fails the
    job — the plain clip is used and the segment is marked not applied."""

    def _make_segment(self, path, duration, size, color, audio_freq=None):
        """A short real MP4 via lavfi: colour bars + optional sine audio."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi",
               "-i", f"color=c={color}:s={size}:d={duration}:r=30"]
        if audio_freq:
            cmd += ["-f", "lavfi",
                    "-i", f"sine=frequency={audio_freq}:duration={duration}"]
            cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                    "-shortest"]
        else:
            cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                    "-pix_fmt", "yuv420p"]
        cmd += [str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())
        self.assertGreater(Path(path).stat().st_size, 0)

    def _fixtures(self, tmp):
        """clip 2s 360x640 + audio, intro 1s 640x360 + audio (different
        aspect — exercises scale+pad), outro 1.5s 360x640 video-only."""
        clip = tmp / "clip.mp4"
        intro = tmp / "intro.mp4"
        outro = tmp / "outro.mp4"
        self._make_segment(clip, 2.0, "360x640", "red", audio_freq=440)
        self._make_segment(intro, 1.0, "640x360", "blue", audio_freq=880)
        self._make_segment(outro, 1.5, "360x640", "green")
        return clip, intro, outro

    def test_intro_clip_outro_concat(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip, intro, outro = self._fixtures(tmp)
            out, intro_ok, outro_ok = muse_worker.apply_brand_assets(
                clip, intro, outro, tmp / "branded.mp4")
            self.assertTrue(intro_ok)
            self.assertTrue(outro_ok)
            self.assertNotEqual(out, clip)
            info = muse_worker.probe_summary(out)
            self.assertEqual((info["width"], info["height"]), (360, 640))
            self.assertTrue(info["has_audio"])
            self.assertAlmostEqual(info["duration"], 4.5, delta=0.5)

    def _center_rgb(self, image_path):
        """Average RGB of an image file, via ffmpeg — pure stdlib, so
        the test runs under any interpreter (no PIL). The fixtures are
        solid-colour frames, so the average is the frame's colour."""
        proc = subprocess.run(
            [muse_worker.FFMPEG, "-v", "error", "-i", str(image_path),
             "-vf", "scale=1:1", "-f", "rawvideo",
             "-pix_fmt", "rgb24", "-"],
            capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(len(proc.stdout), 3)
        return tuple(proc.stdout)

    def test_thumbnail_skips_past_intro(self):
        # A branded clip's thumbnail must show the clip, not the intro
        # card: the frame is taken at intro duration + 1.0s, and at
        # 1.0s it would still be the intro.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            intro = tmp / "intro.mp4"
            self._make_segment(clip, 5.0, "360x640", "green", audio_freq=440)
            self._make_segment(intro, 2.0, "360x640", "red", audio_freq=880)
            out, intro_ok, _outro_ok = muse_worker.apply_brand_assets(
                clip, intro, None, tmp / "branded.mp4")
            self.assertTrue(intro_ok)
            intro_dur = muse_worker._probe_video_info(intro)["duration"]
            self.assertAlmostEqual(intro_dur, 2.0, delta=0.2)
            thumb_intro = muse_worker.extract_thumbnail(
                out, tmp / "thumb_intro.jpg", at_seconds=1.0)
            self.assertIsNotNone(thumb_intro)
            r, g, _b = self._center_rgb(thumb_intro)
            self.assertGreater(r, g)  # still the red intro card
            thumb_clip = muse_worker.extract_thumbnail(
                out, tmp / "thumb_clip.jpg", at_seconds=intro_dur + 1.0)
            self.assertIsNotNone(thumb_clip)
            r, g, _b = self._center_rgb(thumb_clip)
            self.assertGreater(g, r)  # the green clip itself

    def test_intro_only_and_outro_only(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip, intro, outro = self._fixtures(tmp)
            out, intro_ok, outro_ok = muse_worker.apply_brand_assets(
                clip, intro, None, tmp / "branded_i.mp4")
            self.assertEqual((intro_ok, outro_ok), (True, False))
            self.assertAlmostEqual(
                muse_worker.probe_summary(out)["duration"], 3.0, delta=0.5)
            out, intro_ok, outro_ok = muse_worker.apply_brand_assets(
                clip, None, outro, tmp / "branded_o.mp4")
            self.assertEqual((intro_ok, outro_ok), (False, True))
            self.assertAlmostEqual(
                muse_worker.probe_summary(out)["duration"], 3.5, delta=0.5)

    def test_video_only_intro_still_concats(self):
        # The outro fixture has no audio stream: the concat must
        # synthesise a silent track for it, not fail.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip, _intro, outro = self._fixtures(tmp)
            out, intro_ok, outro_ok = muse_worker.apply_brand_assets(
                clip, None, outro, tmp / "branded.mp4")
            self.assertTrue(outro_ok)
            info = muse_worker.probe_summary(out)
            self.assertTrue(info["has_audio"])
            self.assertAlmostEqual(info["duration"], 3.5, delta=0.5)

    def test_corrupt_asset_is_skipped_gracefully(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip, intro, outro = self._fixtures(tmp)
            corrupt = tmp / "corrupt.mp4"
            corrupt.write_bytes(b"")
            # Zero-byte intro: skipped, outro still applied.
            out, intro_ok, outro_ok = muse_worker.apply_brand_assets(
                clip, corrupt, outro, tmp / "branded.mp4")
            self.assertEqual((intro_ok, outro_ok), (False, True))
            self.assertAlmostEqual(
                muse_worker.probe_summary(out)["duration"], 3.5, delta=0.5)
            # Both assets corrupt/missing: the original clip is returned
            # untouched — no ffmpeg pass, no new file.
            out, intro_ok, outro_ok = muse_worker.apply_brand_assets(
                clip, corrupt, tmp / "missing.mp4", tmp / "branded2.mp4")
            self.assertEqual(out, clip)
            self.assertEqual((intro_ok, outro_ok), (False, False))
            self.assertFalse((tmp / "branded2.mp4").exists())

    def test_no_assets_returns_original_untouched(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip, _intro, _outro = self._fixtures(tmp)
            out, intro_ok, outro_ok = muse_worker.apply_brand_assets(clip)
            self.assertEqual(out, clip)
            self.assertEqual((intro_ok, outro_ok), (False, False))
            self.assertFalse((tmp / "clip_branded.mp4").exists())

    def test_download_brand_asset_streams_with_api_key_auth(self):
        captured = {}

        class FakeResp:
            status_code = 200
            text = ""

            def __init__(self, data):
                self._data = data

            def iter_content(self, chunk_size=1 << 20):
                yield self._data

        class FakeRequests:
            def request(self, method, url, headers=None, **kwargs):
                captured["method"] = method
                captured["url"] = url
                captured["headers"] = headers
                captured["stream"] = kwargs.get("stream")
                return FakeResp(b"fake-brand-mp4-bytes")

        api = muse_worker.JobApi("test-key")
        api._requests = FakeRequests()
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "brand_intro.mp4"
            api.download_brand_asset(
                "https://example.invalid/api/v1/brand-assets/1/download", dest)
            self.assertEqual(dest.read_bytes(), b"fake-brand-mp4-bytes")
        self.assertEqual(captured["method"], "GET")
        self.assertEqual(
            captured["url"],
            "https://example.invalid/api/v1/brand-assets/1/download")
        self.assertEqual(captured["headers"]["X-Muse-Api-Key"], "test-key")
        self.assertTrue(captured["stream"])
        # A relative URL is resolved against the backend base.
        api.download_brand_asset("/api/v1/brand-assets/2/download",
                                 Path(d) / "brand2.mp4")
        self.assertEqual(
            captured["url"], "http://127.0.0.1:8000/api/v1/brand-assets/2/download")

    def test_download_brand_assets_skips_unplayable_and_missing(self):
        class StubApi:
            def __init__(self, files):
                self.files = files  # url -> bytes to write

            def download_brand_asset(self, url, dest):
                Path(dest).write_bytes(self.files[url])
                return dest

        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            _clip, intro, _outro = self._fixtures(tmp)
            good_bytes = intro.read_bytes()
            api = StubApi({
                "https://x/intro": good_bytes,
                "https://x/outro": b"not a video at all",
            })
            assets = muse_worker.download_brand_assets(api, {
                "intro": {"id": 1, "download_url": "https://x/intro"},
                "outro": {"id": 2, "download_url": "https://x/outro"},
            }, tmp)
            self.assertEqual(set(assets), {"intro"})
            self.assertTrue(assets["intro"].exists())
            # The unplayable outro file is removed, not left behind.
            self.assertFalse((tmp / "brand_outro_2.mp4").exists())
            # Missing key / empty / non-dict: no assets, no crash.
            self.assertEqual(muse_worker.download_brand_assets(api, None, tmp), {})
            self.assertEqual(muse_worker.download_brand_assets(api, {}, tmp), {})
            self.assertEqual(
                muse_worker.download_brand_assets(api, "nonsense", tmp), {})

    def test_download_brand_assets_download_failure_is_not_fatal(self):
        class FailingApi:
            def download_brand_asset(self, url, dest):
                raise RuntimeError("HTTP 404: gone")

        with tempfile.TemporaryDirectory() as d:
            assets = muse_worker.download_brand_assets(FailingApi(), {
                "intro": {"id": 1, "download_url": "https://x/intro"},
            }, Path(d))
            self.assertEqual(assets, {})

    def test_set_status_sends_brand_flags_only_when_given(self):
        captured = {}

        class FakeResp:
            status_code = 200
            text = "{}"

            def json(self):
                return {}

        class FakeRequests:
            def request(self, method, url, headers=None, **kwargs):
                captured["payload"] = kwargs.get("json")
                return FakeResp()

        api = muse_worker.JobApi("test-key")
        api._requests = FakeRequests()
        api.set_status(1, "Ready", stage="ready", progress=100)
        self.assertNotIn("intro_applied", captured["payload"])
        self.assertNotIn("outro_applied", captured["payload"])
        api.set_status(1, "Ready", stage="ready", progress=100,
                       intro_applied=True, outro_applied=False)
        self.assertEqual(captured["payload"]["intro_applied"], True)
        self.assertEqual(captured["payload"]["outro_applied"], False)

    def _run_process_job(self, job, api, fixture_clip):
        """process_job with every heavy step stubbed except branding:
        the fake render copies a real 2s clip so the concat really runs."""
        segments = [_segment(10.0, 30.0, "One good story here now.")]
        energy = [0.05] * 200
        real_probe = muse_worker.probe_summary

        def fake_probe(path):
            # The fake source gets stubbed info; every real file (the
            # rendered clip, brand assets, branded output) is probed
            # for real so the concat genuinely runs and is validated.
            if str(path) == "/tmp/fake-source.mp4":
                return {"duration": 200.0, "width": 576, "height": 1280,
                        "video_codec": "h264", "fps": 30.0,
                        "has_audio": True}
            return real_probe(path)

        def fake_extract_audio(source, wav_path):
            Path(wav_path).write_bytes(b"\x00" * (44 + 200 * 32000))

        def fake_render_clip(source, clip, settings, segs, out_path,
                             source_info, job_dir, music_bed_path=None):
            Path(out_path).write_bytes(fixture_clip.read_bytes())

        with mock.patch.object(muse_worker, "acquire_source",
                               return_value=(Path("/tmp/fake-source.mp4"), "stubbed")), \
            mock.patch.object(muse_worker, "probe_summary",
                              side_effect=fake_probe), \
            mock.patch.object(muse_worker, "extract_audio",
                              side_effect=fake_extract_audio), \
            mock.patch.object(muse_worker, "transcribe", return_value=segments), \
            mock.patch.object(muse_worker, "wav_rms_profile", return_value=energy), \
            mock.patch.object(muse_worker, "face_profile", return_value=[]), \
            mock.patch.object(muse_worker, "render_clip", side_effect=fake_render_clip), \
            mock.patch.object(muse_worker, "validate_clip",
                              return_value={"duration": 20.0, "width": 1080,
                                            "height": 1920, "size_bytes": 1234}), \
            mock.patch.object(muse_worker, "extract_thumbnail", return_value=None):
            muse_worker.process_job(api, job)

    def test_process_job_reports_brand_flags_on_ready(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip, intro, outro = self._fixtures(tmp)
            job = {"id": 98, "state": "queued", "stale": False,
                   "settings": _settings(clip_count=1, duration_seconds=20),
                   "brand_assets": {
                       "intro": {"id": 1, "download_url": "https://x/intro"},
                       "outro": {"id": 2, "download_url": "https://x/outro"},
                   }}
            api = FakeApi(job)
            api.brand_files = {"https://x/intro": intro,
                               "https://x/outro": outro}
            self._run_process_job(job, api, clip)
            self.assertEqual(len(api.uploads), 1)
            # The uploaded clip is the branded one (2 + 1 + 1.5s).
            self.assertAlmostEqual(
                api.uploads[0]["duration_seconds"], 4.5, delta=0.5)
            ready = [s for s in api.statuses if s["status"] == "Ready"]
            self.assertEqual(len(ready), 1)
            self.assertEqual(ready[0]["intro_applied"], True)
            self.assertEqual(ready[0]["outro_applied"], True)

    def test_process_job_without_brand_assets_sends_no_flags(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip, _intro, _outro = self._fixtures(tmp)
            job = {"id": 98, "state": "queued", "stale": False,
                   "settings": _settings(clip_count=1, duration_seconds=20)}
            api = FakeApi(job)
            self._run_process_job(job, api, clip)
            self.assertEqual(len(api.uploads), 1)
            ready = [s for s in api.statuses if s["status"] == "Ready"]
            self.assertEqual(len(ready), 1)
            self.assertNotIn("intro_applied", ready[0])
            self.assertNotIn("outro_applied", ready[0])


class ClipEnhancementTests(unittest.TestCase):
    """Batch 1 (2026-11-25): auto-zoom, face tracking, silence trim/cut,
    filler removal — all default ON, all honest about what they did.
    Silence/filler cutting runs BEFORE captions: the segment is cleaned
    first and the transcript is re-mapped onto the cleaned timeline."""

    def _make_silence_clip(self, path, duration, silence_spans, color="green",
                           freq=440):
        """A real MP4 with sine audio gated to silence over the given
        spans (source-time seconds)."""
        audio = f"sine=frequency={freq}:duration={duration}"
        gates = ",".join(
            f"volume=enable='between(t,{s},{e})':volume=0"
            for s, e in silence_spans)
        if gates:
            audio += f",{gates}"
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i", f"color=c={color}:s=640x360:d={duration}:r=30",
               "-f", "lavfi", "-i", audio,
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    def _word_segments(self, words):
        """Fake transcript segments from [(start, end, text)] words."""
        return [{"start": words[0][0], "end": words[-1][1],
                 "text": " ".join(w[2] for w in words),
                 "words": [{"start": s, "end": e, "word": t}
                           for s, e, t in words]}]

    def test_feature_on_defaults_on_when_absent(self):
        self.assertTrue(muse_worker._feature_on({}, "auto_zoom"))
        self.assertTrue(muse_worker._feature_on({"auto_zoom": True}, "auto_zoom"))
        self.assertFalse(muse_worker._feature_on({"auto_zoom": False}, "auto_zoom"))
        self.assertFalse(muse_worker._feature_on({"auto_zoom": 0}, "auto_zoom"))
        for key in ("face_tracking", "silence_removal", "filler_removal"):
            self.assertTrue(muse_worker._feature_on({}, key))

    def test_detect_silences_finds_known_silence(self):
        with tempfile.TemporaryDirectory() as d:
            clip = Path(d) / "sil.mp4"
            self._make_silence_clip(clip, 10, [(3, 5)])
            spans = muse_worker.detect_silences(clip, 0, 10)
            self.assertEqual(len(spans), 1)
            self.assertAlmostEqual(spans[0][0], 3.0, delta=0.2)
            self.assertAlmostEqual(spans[0][1], 5.0, delta=0.2)
            # A window offset still reports source times.
            spans = muse_worker.detect_silences(clip, 2, 8)
            self.assertEqual(len(spans), 1)
            self.assertAlmostEqual(spans[0][0], 3.0, delta=0.2)

    def test_detect_silences_ignores_short_silence(self):
        with tempfile.TemporaryDirectory() as d:
            clip = Path(d) / "sil.mp4"
            self._make_silence_clip(clip, 10, [(3, 3.5)])
            self.assertEqual(muse_worker.detect_silences(clip, 0, 10), [])

    def test_filler_spans_finds_fillers(self):
        words = [(0.0, 0.4, "hello"), (0.5, 0.8, "um"), (1.0, 1.4, "world"),
                 (1.6, 1.9, "UH"), (2.0, 2.4, "hmm,"), (2.6, 3.0, "ok")]
        spans, count = muse_worker.filler_spans(
            self._word_segments(words), 0, 3.5)
        self.assertEqual(count, 3)
        self.assertEqual(len(spans), 3)
        self.assertAlmostEqual(spans[0][0], 0.45, delta=0.01)
        self.assertAlmostEqual(spans[0][1], 0.85, delta=0.01)
        self.assertAlmostEqual(spans[2][0], 1.95, delta=0.01)
        # A clean transcript has no filler spans.
        clean = [(0.0, 0.4, "hello"), (0.5, 0.9, "world")]
        spans, count = muse_worker.filler_spans(
            self._word_segments(clean), 0, 1.0)
        self.assertEqual((spans, count), ([], 0))

    def test_merge_cuts_merges_overlaps(self):
        self.assertEqual(
            muse_worker.merge_cuts([(0, 2), (1.5, 3), (5, 6)]),
            [(0, 3), (5, 6)])
        self.assertEqual(muse_worker.merge_cuts([(5, 6), (0, 1)]),
                         [(0, 1), (5, 6)])

    def test_remap_segments_shifts_and_drops_fillers(self):
        words = [(0.0, 1.0, "hello"), (1.0, 1.3, "um"), (1.5, 2.5, "world")]
        remapped = muse_worker.remap_segments(
            self._word_segments(words), 0, [(1.0, 1.3)])
        self.assertEqual(len(remapped), 1)
        self.assertEqual(remapped[0]["text"], "hello world")
        got = [(w["start"], w["end"], w["word"]) for w in remapped[0]["words"]]
        self.assertAlmostEqual(got[0][0], 0.0, delta=0.01)
        self.assertAlmostEqual(got[1][0], 1.2, delta=0.01)
        self.assertAlmostEqual(got[1][1], 2.2, delta=0.01)

    def test_zoom_moments_from_energy_profile(self):
        profile = [0.1, 0.1, 0.9, 0.95, 0.9, 0.1, 0.1, 0.8, 0.85, 0.1]
        self.assertEqual(muse_worker.zoom_moments(profile, 0, 10),
                         [(2.0, 5.0), (7.0, 9.0)])
        self.assertEqual(muse_worker.zoom_moments([0.0] * 10, 0, 10), [])
        self.assertEqual(muse_worker.zoom_moments([], 0, 10), [])
        # A single hot second is still a moment.
        self.assertEqual(
            muse_worker.zoom_moments([0.1, 0.1, 0.9, 0.1, 0.1], 0, 5),
            [(2.0, 3.0)])

    def test_zoompan_filter_none_without_moments(self):
        self.assertIsNone(muse_worker.zoompan_filter([], 1080, 1920))
        chain = muse_worker.zoompan_filter([(2.0, 5.0)], 1080, 1920)
        self.assertIn("zoompan", chain)
        self.assertIn("2.000", chain)
        self.assertIn("5.000", chain)
        self.assertIn("s=1080x1920", chain)
        # Two moments combine with max(), never a sum past 1.08x.
        chain = muse_worker.zoompan_filter([(1.0, 2.0), (4.0, 6.0)], 1080, 1920)
        self.assertIn("max(", chain)
        self.assertEqual(chain.count("1+0.08*"), 1)

    def test_smooth_trajectory_averages(self):
        samples = [(0.0, 0.2, 0.5, 0.1, 0.1), (2.0, 0.4, 0.5, 0.1, 0.1),
                   (4.0, 0.6, 0.5, 0.1, 0.1)]
        smoothed = muse_worker._smooth_trajectory(samples)
        self.assertAlmostEqual(smoothed[0][1], 0.3, delta=0.01)
        self.assertAlmostEqual(smoothed[1][1], 0.4, delta=0.01)
        self.assertAlmostEqual(smoothed[2][1], 0.5, delta=0.01)

    def test_pan_expr_interpolates(self):
        samples = [(0.0, 0.2, 0.5, 0.1, 0.1), (4.0, 0.6, 0.5, 0.1, 0.1)]
        expr = muse_worker._pan_expr(samples, 0)
        self.assertIn("if(lt(t,4.000", expr)
        self.assertIn("0.2000", expr)
        self.assertIn("0.6000", expr)

    def test_face_track_no_face_returns_empty(self):
        with tempfile.TemporaryDirectory() as d:
            clip = Path(d) / "plain.mp4"
            self._make_silence_clip(clip, 6, [])
            self.assertEqual(
                muse_worker.face_track_trajectory(clip, 0, 5, 640, 360), [])

    def test_cleaning_renders_shorter_clip_maximum_mode(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "sil.mp4"
            self._make_silence_clip(clip, 10, [(3, 5)])
            words = [(i * 0.5, i * 0.5 + 0.3, f"w{i}") for i in range(10)]
            settings = _settings(layout="center_crop", captions_enabled=False,
                                 duration_mode="maximum", duration_seconds=5)
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(clip)
            clip_dict = {"start": 0.0, "end": 5.0}
            muse_worker.render_clip(clip, clip_dict, settings,
                                    self._word_segments(words), out, info, tmp)
            rendered = muse_worker.probe_summary(out)
            self.assertEqual((rendered["width"], rendered["height"]),
                             (1080, 1920))
            # The 3-5s silence (2s) was cut: 5s window -> ~3s clip.
            self.assertAlmostEqual(rendered["duration"], 3.0, delta=0.4)
            stats = clip_dict["_batch1_stats"]
            self.assertAlmostEqual(stats["silence_trimmed"], 2.0, delta=0.3)
            self.assertEqual(stats["fillers_cut"], 0)

    def test_captions_default_off_when_setting_absent(self):
        # Captions default OFF (user rule 2026-11-30): a render whose
        # settings omit captions_enabled writes no subtitle file at
        # all — no .ass/.srt in the job dir.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "cap.mp4"
            self._make_silence_clip(clip, 10, [])
            words = [(i * 0.5, i * 0.5 + 0.3, f"w{i}") for i in range(16)]
            settings = _settings(layout="center_crop",
                                 duration_mode="maximum", duration_seconds=8)
            del settings["captions_enabled"]
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(clip)
            clip_dict = {"start": 0.0, "end": 8.0}
            muse_worker.render_clip(clip, clip_dict, settings,
                                    self._word_segments(words), out, info, tmp)
            self.assertEqual(list(tmp.glob("*.ass")), [])
            self.assertEqual(list(tmp.glob("*.srt")), [])

    def test_captions_on_when_setting_true_writes_subtitle_file(self):
        # Positive control for the default above: an explicit True
        # still burns captions and writes the .ass file.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "cap.mp4"
            self._make_silence_clip(clip, 10, [])
            words = [(i * 0.5, i * 0.5 + 0.3, f"w{i}") for i in range(16)]
            settings = _settings(layout="center_crop", captions_enabled=True,
                                 duration_mode="maximum", duration_seconds=8)
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(clip)
            clip_dict = {"start": 0.0, "end": 8.0}
            muse_worker.render_clip(clip, clip_dict, settings,
                                    self._word_segments(words), out, info, tmp)
            self.assertEqual(len(list(tmp.glob("*.ass"))), 1)

    def test_filler_removal_cuts_filler_words(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "fill.mp4"
            self._make_silence_clip(clip, 10, [])
            words = []
            for i in range(16):
                text = "um" if i == 4 else ("uh" if i == 12 else f"w{i}")
                words.append((i * 0.5, i * 0.5 + 0.3, text))
            settings = _settings(layout="center_crop", captions_enabled=False,
                                 duration_mode="maximum", duration_seconds=8)
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(clip)
            clip_dict = {"start": 0.0, "end": 8.0}
            muse_worker.render_clip(clip, clip_dict, settings,
                                    self._word_segments(words), out, info, tmp)
            rendered = muse_worker.probe_summary(out)
            # Two ~0.4s filler spans cut: 8s -> ~7.2s.
            self.assertAlmostEqual(rendered["duration"], 7.2, delta=0.4)
            self.assertEqual(clip_dict["_batch1_stats"]["fillers_cut"], 2)

    def test_zoom_renders_real_clip(self):
        demo = (Path(__file__).resolve().parents[3]
                / "demo" / "demo-source-3min.mp4")
        if not demo.exists():
            self.skipTest(f"demo source missing: {demo}")
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            out = tmp / "zoom.mp4"
            settings = _settings(layout="center_crop", captions_enabled=False)
            info = muse_worker.probe_summary(demo)
            clip_dict = {"start": 10.0, "end": 15.0,
                         "_zoom_moments": [(11.0, 13.0)]}
            muse_worker.render_clip(demo, clip_dict, settings, [], out,
                                    info, tmp)
            rendered = muse_worker.probe_summary(out)
            self.assertEqual((rendered["width"], rendered["height"]),
                             (1080, 1920))
            self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.5)
            self.assertEqual(clip_dict["_batch1_stats"]["zoom_moments"], 1)

    def test_face_tracking_falls_back_without_face(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "plain.mp4"
            self._make_silence_clip(clip, 10, [])
            settings = _settings(layout="center_crop", captions_enabled=False,
                                 duration_mode="maximum", duration_seconds=5)
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(clip)
            clip_dict = {"start": 0.0, "end": 5.0}
            muse_worker.render_clip(clip, clip_dict, settings, [], out,
                                    info, tmp)
            rendered = muse_worker.probe_summary(out)
            self.assertEqual((rendered["width"], rendered["height"]),
                             (1080, 1920))
            stats = clip_dict["_batch1_stats"]
            self.assertFalse(stats["face_tracked"])
            self.assertIsNotNone(stats["face_fallback"])

    def test_all_off_renders_plain_clip(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "sil.mp4"
            self._make_silence_clip(clip, 10, [(3, 5)])
            words = [(i * 0.5, i * 0.5 + 0.3, f"w{i}") for i in range(10)]
            settings = _settings(layout="center_crop", captions_enabled=False,
                                 duration_mode="maximum", duration_seconds=5,
                                 auto_zoom=False, face_tracking=False,
                                 silence_removal=False, filler_removal=False)
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(clip)
            clip_dict = {"start": 0.0, "end": 5.0}
            muse_worker.render_clip(clip, clip_dict, settings,
                                    self._word_segments(words), out, info, tmp)
            rendered = muse_worker.probe_summary(out)
            # Nothing cleaned, nothing zoomed: the full 5s window.
            self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.4)
            stats = clip_dict["_batch1_stats"]
            self.assertEqual(stats["silence_trimmed"], 0.0)
            self.assertEqual(stats["fillers_cut"], 0)
            self.assertEqual(stats["zoom_moments"], 0)
            self.assertFalse(stats["face_tracked"])
            self.assertIsNone(stats["face_fallback"])
            self.assertIsNone(stats["cleaning_skipped"])

    def test_extend_window_for_cleaning(self):
        with tempfile.TemporaryDirectory() as d:
            clip = Path(d) / "sil.mp4"
            self._make_silence_clip(clip, 10, [(3, 5)])
            words = [(i * 0.5, i * 0.5 + 0.3, f"w{i}") for i in range(20)]
            settings = _settings(duration_mode="exact", duration_seconds=5)
            # Window [0,5] cleans to ~3s; extending the end to ~7 restores 5s
            # (silencedetect reports 3.019-5.015, so the exact end wobbles
            # by a few hundredths — assert approximately).
            ns, ne, cuts, _stats = muse_worker._extend_window_for_cleaning(
                clip, self._word_segments(words), 0.0, 5.0, settings, 10.0)
            self.assertAlmostEqual(ns, 0.0, delta=0.01)
            self.assertAlmostEqual(ne, 7.0, delta=0.05)
            self.assertEqual(len(cuts), 1)
            # A window that cannot be extended far enough keeps its
            # original bounds with no cuts (renders uncleaned).
            small = Path(d) / "small.mp4"
            self._make_silence_clip(small, 6, [(3, 5)])
            ns, ne, cuts, _stats = muse_worker._extend_window_for_cleaning(
                small, self._word_segments(words), 0.0, 5.0, settings, 6.0)
            self.assertEqual((ns, ne), (0.0, 5.0))
            self.assertEqual(cuts, [])

    def test_ready_note_reports_enhancements(self):
        rendered = [
            {"_batch1_stats": {"silence_trimmed": 2.0, "fillers_cut": 3,
                               "zoom_moments": 1, "face_tracked": True,
                               "face_fallback": None, "cleaning_skipped": None}},
            {"_batch1_stats": {"silence_trimmed": 0.0, "fillers_cut": 0,
                               "zoom_moments": 0, "face_tracked": False,
                               "face_fallback": "no face found in this clip — centre crop used",
                               "cleaning_skipped": None}},
        ]
        note = muse_worker._ready_note(
            [{"signals": []}, {"signals": []}], 2, [], rendered=rendered)
        self.assertIn("trimmed 2.0s of silence", note)
        self.assertIn("cut 3 filler word(s)", note)
        self.assertIn("Auto-zoom punch-in applied to 1 clip(s)", note)
        self.assertIn("Face tracking followed the speaker in 1 clip(s)", note)
        self.assertIn("Face tracking fallback: no face found", note)
        # No enhancements and a full count: no note at all.
        self.assertIsNone(muse_worker._ready_note(
            [{"signals": []}], 1, [], rendered=[{"_batch1_stats": {}}]))


class Batch2Tests(unittest.TestCase):
    """Batch 2 (2026-11-25): quality boost (CRF 18, unsharp, loudnorm
    -14 LUFS, AAC 192k), hook bonus in highlight selection, headline
    styles + smarter headline picking, caption auto-fit, caption
    position selector."""

    def _words_at(self, pairs):
        return [{"start": s, "end": e, "word": w} for s, e, w in pairs]

    def _manual_segment(self, start, end, pairs):
        words = self._words_at(pairs)
        return {"start": start, "end": end,
                "text": " ".join(w[2] for w in pairs), "words": words}

    # --- Hook bonus ---

    def test_hook_bonus_prefers_strong_opening(self):
        # Two 20s speech windows, equal overall density/coverage, but
        # A opens on dense loud speech while B opens on a pause and
        # gets dense later. A must out-score B and be chosen first.
        a_words = [(5.0 + i * 0.25, 5.25 + i * 0.25, f"a{i}")
                   for i in range(12)]
        a_words += [(8.0 + i, 8.8 + i, f"a{i + 12}") for i in range(17)]
        b_words = [(35.0, 35.5, "b0"), (36.5, 37.0, "b1")]
        b_words += [(38.0 + i * 0.63, 38.5 + i * 0.63, f"b{i + 2}")
                    for i in range(27)]
        segments = [self._manual_segment(5.0, 25.0, a_words),
                    self._manual_segment(35.0, 55.0, b_words)]
        energy = [0.1] * 60
        for i in (5, 6, 7):
            energy[i] = 0.9
        for i in range(8, 25):
            energy[i] = 0.3
        for i in range(38, 55):
            energy[i] = 0.41
        clips = muse_worker.select_highlights(
            segments, 60.0,
            _settings(clip_count=2, duration_seconds=20), energy, [])
        self.assertEqual(len(clips), 2)
        a, b = clips[0], clips[1]
        self.assertAlmostEqual(a["start"], 4.5, delta=0.01)
        self.assertAlmostEqual(b["start"], 34.5, delta=0.01)
        self.assertGreater(a["score"], b["score"])
        # Batch 15: the hook term is now density 0.4 + energy 0.4 +
        # question 0.1 + face 0.1. A opens dense + loud (0.8) but has
        # no question and no face, so it caps at 0.8 — still a strong
        # opening, still out-scores B (0.14).
        self.assertGreaterEqual(a["hook"], 0.8)
        self.assertLess(b["hook"], 0.3)
        self.assertIn("strong_opening", a["signals"])
        self.assertNotIn("strong_opening", b["signals"])
        self.assertEqual(a["score_breakdown"]["Hook"], 80)
        self.assertIn("opening hook", a["reason"])

    # --- Caption auto-fit ---

    def test_auto_fit_scales_a_long_word(self):
        # One 28-letter word at punchy size 96 measures 1524px with
        # real Noto Sans Black widths (Batch 9 font map — punchy's own
        # typeface; DejaVu Sans Bold measured 1643px in Batch 6). The
        # old per-glyph estimator said 1398px and fitted fs 65, which
        # would STILL overflow the 960px margin. Real measurement fits
        # it to 60 (96 * 960 / 1524). Safe zone OFF here so the test
        # pins the fit itself, not the safe-zone width.
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "fit.ass"
            segments = [_segment(10.0, 20.0, "antidisestablishmentarianism")]
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 10.0, 40.0, "punchy", path, 864, 1080, 1920, "split",
                caption_safe_zone=False))
            text = path.read_text()
            self.assertIn("{\\fs60}", text)

    def test_auto_fit_leaves_normal_phrases_alone(self):
        # "climb the tower" measures 868px at fs 96 (real DejaVu Sans
        # Bold widths, Batch 6) — inside the 960px margin, so no
        # {\\fs} override. ("we climb the tower" is 1059px and now
        # correctly shrinks — the old estimator said 829px and let it
        # through at full size, 21px from the frame edge.)
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "nofit.ass"
            segments = [_segment(10.0, 20.0, "climb the tower")]
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 10.0, 40.0, "punchy", path, 864, 1080, 1920, "split",
                caption_safe_zone=False))
            self.assertNotIn("{\\fs", path.read_text())

    # --- Headline picking ---

    def test_headline_picker_prefers_content_over_filler(self):
        segments = [
            _segment(10.0, 20.0, "um uh hmm yeah so"),
            _segment(22.0, 32.0, "climb the tower now"),
        ]
        headline = muse_worker.derive_on_screen_text(
            {"start": 10.0, "end": 40.0}, segments, {})
        self.assertEqual(headline, "CLIMB THE TOWER NOW")

    def test_headline_picker_rejects_repeated_word(self):
        # "tower" x4 spoken fast (dense) vs "we climb the tower"
        # spoken slow: without the repeat penalty the dense repeat
        # would win; with it, the real phrase wins.
        words = [(10.0 + i * 0.4, 10.4 + i * 0.4, "tower") for i in range(4)]
        words += [(14.0, 15.5, "we"), (15.5, 17.0, "climb"),
                  (17.0, 18.5, "the"), (18.5, 20.0, "tower")]
        segments = [self._manual_segment(10.0, 20.0, words)]
        headline = muse_worker.derive_on_screen_text(
            {"start": 10.0, "end": 20.0}, segments, {})
        # Batch 9: the winning phrase "we climb the tower" starts on
        # the stopword "we", so the edge is trimmed — a headline
        # never starts on a stopword.
        self.assertEqual(headline, "CLIMB THE TOWER")

    # --- Headline styles ---

    def test_headline_styles_render_differently(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            for style, needle in (
                    ("bold_bar", ",8,40,40,120,1"),
                    ("lower_third", ",2,40,40,40,1"),
                    ("big_centre", ",5,40,40,0,1")):
                path = tmp / f"{style}.ass"
                self.assertTrue(muse_worker.write_headline_ass(
                    "WIN THE PS5 TODAY", 30.0, path, 1080, 1920, style))
                self.assertIn(needle, path.read_text())
            # lower_third uses an opaque box (BorderStyle 3).
            self.assertIn(",3,2,0,2,40,40,40,1",
                          (tmp / "lower_third.ass").read_text())
            # Unknown style falls back to the bold bar.
            path = tmp / "unknown.ass"
            muse_worker.write_headline_ass(
                "WIN THE PS5 TODAY", 30.0, path, 1080, 1920, "nope")
            self.assertIn(",8,40,40,120,1", path.read_text())

    # --- Caption position ---

    def test_caption_positions_move_captions(self):
        # Safe zone OFF here so the test pins position (MarginV), not
        # the Batch 6 safe-zone margins.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            segments = [_segment(10.0, 20.0, "we climb the tower")]
            # bottom (default): on the split divider (864 - 96/2 = 816).
            path = tmp / "bottom.ass"
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       864, 1080, 1920, "split",
                                       caption_safe_zone=False)
            self.assertIn(",8,40,40,816,1", path.read_text())
            # top: below the headline band.
            path = tmp / "top.ass"
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       864, 1080, 1920, "split", "top",
                                       caption_safe_zone=False)
            self.assertIn(",8,40,40,300,1", path.read_text())
            # middle: vertically centred (1920/2 - 96/2 = 912).
            path = tmp / "middle.ass"
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       864, 1080, 1920, "split", "middle",
                                       caption_safe_zone=False)
            self.assertIn(",8,40,40,912,1", path.read_text())
            # middle + big_centre headline: dropped to 62% (1190) so
            # the captions never overlap the centred headline.
            path = tmp / "middle_big.ass"
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       864, 1080, 1920, "split",
                                       "middle", "big_centre",
                                       caption_safe_zone=False)
            self.assertIn(",8,40,40,1190,1", path.read_text())
            # Unknown position falls back to bottom.
            path = tmp / "unknown.ass"
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       864, 1080, 1920, "split", "sideways",
                                       caption_safe_zone=False)
            self.assertIn(",8,40,40,816,1", path.read_text())

    def test_caption_position_bottom_keeps_clean_subs_spot(self):
        # clean_subs keeps its established bottom-centre spot (2, 40)
        # at the default position — it does not move to the divider.
        # Safe zone OFF so the test pins the spot, not the margins.
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "clean.ass"
            segments = [_segment(10.0, 20.0, "we climb the tower")]
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 10.0, 40.0, "clean_subs", path,
                864, 1080, 1920, "split", caption_safe_zone=False))
            self.assertIn(",2,40,40,40,1", path.read_text())

    # --- Quality boost ---

    def test_tracked_crop_quotes_its_time_expression(self):
        # Regression (found by proof Job #39, 2026-11-25): the
        # face-tracking crop offset is a nested if()/min()/max()
        # expression full of commas. Unquoted, ffmpeg's filtergraph
        # parser split it into separate filters and the render died
        # with "No such filter: '0.000)'" — but only when a face was
        # actually found, which is why Batch 1's proofs (no face in
        # frame) never saw it. The offsets must be single-quoted.
        track = [(0.0, 0.5, 0.5, 0.1, 0.1), (2.0, 0.6, 0.5, 0.1, 0.1),
                 (4.0, 0.55, 0.5, 0.1, 0.1)]
        wide = muse_worker._tracked_crop(1280, 720, 1080, 1920, track)
        self.assertIn(":'", wide)
        self.assertIn("':0,scale=1080:1920", wide)
        tall = muse_worker._tracked_crop(720, 1280, 1080, 1920, track)
        self.assertIn(":0:'", tall)
        self.assertIn("',scale=1080:1920", tall)
        inset = muse_worker._tracked_inset_crop(
            (0.5, 0.5, 0.1, 0.1), 1280, 720, track)
        self.assertIsNotNone(inset)
        self.assertEqual(inset.count("'"), 4)

    def test_render_with_face_tracking_trajectory(self):
        # The tracked crop must render through real ffmpeg — this is
        # the end-to-end half of the quoting regression test above.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "src.mp4"
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi", "-i", "color=c=green:s=640x360:d=5:r=30",
                   "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
                   "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                   "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                   "-shortest", str(clip)]
            proc = subprocess.run(cmd, capture_output=True, text=True,
                                  timeout=120)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            settings = _settings(layout="center_crop", captions_enabled=False,
                                 duration_mode="maximum", duration_seconds=5,
                                 auto_zoom=False, face_tracking=True,
                                 silence_removal=False, filler_removal=False)
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(clip)
            track = [(0.0, 0.5, 0.5, 0.1, 0.1), (2.0, 0.6, 0.5, 0.1, 0.1),
                     (4.0, 0.55, 0.5, 0.1, 0.1)]
            with mock.patch.object(muse_worker, "face_track_trajectory",
                                   return_value=track):
                muse_worker.render_clip(clip, {"start": 0.0, "end": 5.0},
                                        settings, [], out, info, tmp)
            rendered = muse_worker.probe_summary(out)
            self.assertEqual((rendered["width"], rendered["height"]),
                             (1080, 1920))
            self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.4)

    def test_render_loudness_near_minus_14_lufs(self):
        # A real render with default settings: 5s sine-audio clip.
        # The output must measure about -14 LUFS integrated (±2),
        # be 1080x1920 h264 + aac, and last the promised 5s.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "src.mp4"
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi", "-i", "color=c=green:s=640x360:d=5:r=30",
                   "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
                   "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                   "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                   "-shortest", str(clip)]
            proc = subprocess.run(cmd, capture_output=True, text=True,
                                  timeout=120)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            settings = _settings(layout="center_crop", captions_enabled=False,
                                 duration_mode="maximum", duration_seconds=5,
                                 auto_zoom=False, face_tracking=False,
                                 silence_removal=False, filler_removal=False)
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(clip)
            muse_worker.render_clip(clip, {"start": 0.0, "end": 5.0},
                                    settings, [], out, info, tmp)
            rendered = muse_worker.probe_summary(out)
            self.assertEqual((rendered["width"], rendered["height"]),
                             (1080, 1920))
            self.assertEqual(rendered["video_codec"], "h264")
            self.assertEqual(rendered["audio_codec"], "aac")
            self.assertTrue(rendered["has_audio"])
            self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.4)
            loud = self._measure_loudness(out)
            self.assertIsNotNone(loud, "loudnorm measurement produced no JSON")
            self.assertGreaterEqual(loud, -16.0)
            self.assertLessEqual(loud, -12.0)

    @staticmethod
    def _measure_loudness(path: Path) -> float | None:
        """Integrated loudness (LUFS) of a file, via ffmpeg loudnorm
        in measure mode (its input_i is the file's own loudness)."""
        proc = subprocess.run(
            [muse_worker.FFMPEG, "-i", str(path), "-af",
             "loudnorm=print_format=json", "-f", "null", "-"],
            capture_output=True, text=True, timeout=120)
        m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", proc.stderr or "", re.S)
        if not m:
            return None
        try:
            return float(json.loads(m.group(0))["input_i"])
        except (ValueError, KeyError, TypeError):
            return None


class Batch3Tests(unittest.TestCase):
    """Batch 3 (2026-11-25): five new animated caption styles, beat-synced
    cuts/zoom, captions auto-translate (MyMemory), multi-ratio export."""

    NEW_STYLES = ["word_zoom", "word_fade", "highlight_sweep",
                  "bounce_in", "glitch_pop"]

    def _words_at(self, pairs):
        return [{"start": s, "end": e, "word": w} for s, e, w in pairs]

    def _manual_segment(self, start, end, pairs):
        words = self._words_at(pairs)
        return {"start": start, "end": end,
                "text": " ".join(w[2] for w in pairs), "words": words}

    def _make_clip(self, path, duration=10, freq=440):
        """A real MP4: green frames + a sine tone (no silence gaps)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c=green:s=640x360:d={duration}:r=30",
               "-f", "lavfi", "-i", f"sine=frequency={freq}:duration={duration}",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    def _ass_for(self, style, tmp):
        segments = [self._manual_segment(
            0.0, 5.0, [(0.5, 0.9, "hello"), (1.0, 1.4, "brave"),
                       (1.5, 1.9, "new"), (2.0, 2.4, "world")])]
        path = tmp / f"{style}.ass"
        self.assertTrue(muse_worker.write_clip_ass(
            segments, 0.0, 5.0, style, path, 864, 1080, 1920, "split"))
        return path.read_text()

    # --- Five new caption styles ---

    def test_new_styles_in_dict(self):
        for style in self.NEW_STYLES:
            self.assertIn(style, muse_worker.CAPTION_STYLES)
        # Batch 6 (2026-11-25) adds three platform styles (tiktok_bold,
        # reels_clean, shorts_minimal): 20 + 3 = 23.
        self.assertEqual(len(muse_worker.CAPTION_STYLES), 25)

    def test_new_styles_render_distinct_ass(self):
        # Every new style must burn real, distinct libass transforms —
        # not the same file under five names.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            texts = {s: self._ass_for(s, tmp) for s in self.NEW_STYLES}
            # Each style's file is different from every other style's.
            self.assertEqual(len(set(texts.values())), 5)
            # word_zoom: lands at 120% and settles to 100%.
            self.assertIn("\\fscx120\\fscy120\\t(0,300,\\fscx100\\fscy100)",
                          texts["word_zoom"])
            # word_fade: alpha ramp from fully transparent.
            self.assertIn("\\alpha&HFF&\\t(0,250,\\alpha&H00&)",
                          texts["word_fade"])
            # highlight_sweep: opaque yellow box (BorderStyle 3) behind
            # black text, one word per event.
            self.assertIn(",3,0,0,", texts["highlight_sweep"])
            self.assertIn("&H0000FFFF", texts["highlight_sweep"])
            self.assertIn("Dialogue: 0,0:00:00.50,0:00:00.90,HighlightSweep",
                          texts["highlight_sweep"])
            # bounce_in: overshoot AND undershoot settle (118 -> 95 ->
            # 100) — `bounce` has the overshoot but no 95 undershoot.
            self.assertIn("\\fscx118\\fscy118", texts["bounce_in"])
            self.assertIn("\\fscx95\\fscy95", texts["bounce_in"])
            bounce = self._ass_for("bounce", tmp)
            self.assertNotIn("\\fscx95\\fscy95", bounce)
            # glitch_pop: rapid magenta -> cyan colour flicker on each
            # word change (libass has no true RGB split — documented
            # in the worker).
            self.assertIn("\\1c&HFF00FF&", texts["glitch_pop"])
            self.assertIn("\\1c&H00FFFF&", texts["glitch_pop"])

    def test_new_style_burns_through_real_ffmpeg(self):
        # The riskiest transforms (a \1c colour change inside a \t)
        # must survive a real subtitles burn, not just ASS text.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            self._make_clip(src, 5)
            words = [(0.5 + i * 0.5, 0.9 + i * 0.5, w)
                     for i, w in enumerate(["glitch", "it", "up", "now"])]
            segments = [self._manual_segment(0.0, 5.0, words)]
            settings = _settings(layout="center_crop", captions_enabled=True,
                                 caption_style="glitch_pop",
                                 duration_mode="maximum", duration_seconds=5)
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(src)
            muse_worker.render_clip(src, {"start": 0.0, "end": 5.0},
                                    settings, segments, out, info, tmp)
            rendered = muse_worker.probe_summary(out)
            self.assertEqual((rendered["width"], rendered["height"]),
                             (1080, 1920))
            self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.4)

    # --- Beat sync ---

    def test_detect_beats_finds_onsets(self):
        # Flat 0.2 with sharp jumps at seconds 5 and 12 (0.2 -> 0.9).
        # Beats sit at the centre of the onset second.
        profile = [0.2] * 20
        profile[5] = 0.9
        profile[6] = 0.85
        profile[12] = 0.95
        profile[13] = 0.9
        self.assertEqual(muse_worker.detect_beats(profile), [5.5, 12.5])
        # Flat audio: no rise anywhere, no beats.
        self.assertEqual(muse_worker.detect_beats([0.2] * 20), [])
        self.assertEqual(muse_worker.detect_beats([]), [])
        self.assertEqual(muse_worker.detect_beats([0.0] * 10), [])

    def test_snap_zoom_moments_moves_start_to_beat(self):
        moments, n = muse_worker.snap_zoom_moments_to_beats(
            [(10.2, 12.0), (20.0, 22.0)], [10.5, 30.0], 0.0, 60.0)
        # First moment snaps +0.3 (start 10.5, end keeps its length);
        # second is nowhere near a beat and stays put.
        self.assertEqual(n, 1)
        self.assertAlmostEqual(moments[0][0], 10.5, places=3)
        self.assertAlmostEqual(moments[0][1], 12.3, places=3)
        self.assertEqual(moments[1], (20.0, 22.0))
        # A moment the clamp would crush below 0.5s stays put: the
        # 0.4s moment (0.3, 0.7) in a [0.2, 0.6] clip cannot snap to
        # beat 0.0 without losing its length.
        moments, n = muse_worker.snap_zoom_moments_to_beats(
            [(0.3, 0.7)], [0.0], 0.2, 0.6)
        self.assertEqual((moments, n), ([(0.3, 0.7)], 0))

    def test_snap_windows_preserves_duration_and_avoids_overlap(self):
        windows = [
            {"start": 10.0, "end": 30.0, "duration": 20.0, "words": 10,
             "signals": [], "reason": "Score 0.80 (viral 80/100): test."},
            {"start": 40.0, "end": 60.0, "duration": 20.0, "words": 10,
             "signals": [], "reason": "Score 0.70 (viral 70/100): test."},
        ]
        n = muse_worker.snap_windows_to_beats(windows, [10.4, 40.4], 120.0)
        self.assertEqual(n, 2)
        for w in windows:
            # Duration preserved EXACTLY — the promise is never broken
            # to chase a beat.
            self.assertAlmostEqual(w["duration"], 20.0, places=3)
        self.assertAlmostEqual(windows[0]["start"], 10.4, places=3)
        self.assertAlmostEqual(windows[0]["end"], 30.4, places=3)
        self.assertIn("beat_aligned", windows[0]["signals"])
        self.assertIn("Beat-aligned start.", windows[0]["reason"])
        # A shift that would overlap the neighbour is refused.
        windows = [
            {"start": 10.0, "end": 30.0, "duration": 20.0, "words": 10,
             "signals": [], "reason": "x"},
            {"start": 30.2, "end": 50.2, "duration": 20.0, "words": 10,
             "signals": [], "reason": "y"},
        ]
        n = muse_worker.snap_windows_to_beats(windows, [10.4], 120.0)
        self.assertEqual(n, 0)
        self.assertEqual((windows[0]["start"], windows[0]["end"]),
                         (10.0, 30.0))
        # A shift past the end of the source is refused.
        windows = [{"start": 100.0, "end": 120.0, "duration": 20.0, "words": 10,
                    "signals": [], "reason": "x"}]
        n = muse_worker.snap_windows_to_beats(windows, [100.4], 120.0)
        self.assertEqual(n, 0)
        self.assertEqual((windows[0]["start"], windows[0]["end"]),
                         (100.0, 120.0))

    def test_beat_snap_never_breaks_exact_duration(self):
        # Full selection + snap on a fixture: every window still
        # measures exactly the promised duration afterwards. The
        # windows start 0.3s off a beat (4.8 vs beat 4.5, 34.8 vs
        # 34.5), so both actually snap — and still measure 20.0s.
        segments = [_segment(5.3, 25.3, "we climb the tower now fast"),
                    _segment(35.3, 55.3, "look at the highest point here")]
        energy = [0.2] * 60
        for i in (4, 5, 6):
            energy[i] = 0.9
        for i in (34, 35):
            energy[i] = 0.9
        clips = muse_worker.select_highlights(
            segments, 60.0, _settings(clip_count=2, duration_seconds=20),
            energy, [])
        self.assertEqual(len(clips), 2)
        beats = muse_worker.detect_beats(energy)
        self.assertEqual(beats, [4.5, 34.5])
        n = muse_worker.snap_windows_to_beats(clips, beats, 60.0)
        self.assertEqual(n, 2)
        for c in clips:
            self.assertAlmostEqual(c["duration"], 20.0, places=3)
            self.assertAlmostEqual(c["end"] - c["start"], 20.0, places=3)
        self.assertAlmostEqual(clips[0]["start"], 4.5, places=3)
        self.assertAlmostEqual(clips[1]["start"], 34.5, places=3)

    # --- Captions auto-translate ---

    def test_translation_fallback_on_failed_api_call(self):
        # The API itself fails (network error): every segment keeps its
        # original text and the status says so.
        segments = [_segment(0.0, 5.0, "hello brave new world")]
        import urllib.error
        with mock.patch.object(
                muse_worker.urllib.request, "urlopen",
                side_effect=urllib.error.URLError("no network")):
            out, info = muse_worker.translate_segments(
                segments, "ur", source_language="english")
        self.assertEqual(info["status"], "unavailable")
        self.assertEqual(info["failed"], 1)
        self.assertEqual(out[0]["text"], "hello brave new world")
        # The input segments are untouched.
        self.assertEqual(segments[0]["text"], "hello brave new world")

    def test_translation_quota_warning_is_not_a_translation(self):
        # MyMemory answers 429 with the quota warning AS the
        # translatedText — it must never be used as a caption.
        body = json.dumps({
            "responseData": {"translatedText":
                             "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE "
                             "TRANSLATIONS FOR TODAY"},
            "responseStatus": 429}).encode()
        resp = mock.MagicMock()
        resp.read.return_value = body
        resp.__enter__.return_value = resp
        resp.__exit__.return_value = False
        segments = [_segment(0.0, 5.0, "hello brave new world")]
        with mock.patch.object(muse_worker.urllib.request, "urlopen",
                               return_value=resp):
            out, info = muse_worker.translate_segments(
                segments, "ur", source_language="english")
        self.assertEqual(info["status"], "unavailable")
        self.assertNotIn("MYMEMORY WARNING", out[0]["text"])

    def test_translation_success_and_cache(self):
        segments = [_segment(0.0, 5.0, "hello world"),
                    _segment(6.0, 11.0, "hello world")]
        calls: list[str] = []

        def fake_translate(text, source, target):
            calls.append(text)
            return "ہیلو دنیا"

        with mock.patch.object(muse_worker, "_mymemory_translate",
                               side_effect=fake_translate):
            out, info = muse_worker.translate_segments(
                segments, "ur", source_language="english")
        self.assertEqual(info["status"], "ok")
        self.assertEqual(info["translated"], 2)
        # The repeated line is translated ONCE (in-memory cache).
        self.assertEqual(calls, ["hello world"])
        for seg in out:
            self.assertEqual(seg["text"], "ہیلو دنیا")
            # Translated words spread evenly across the segment span.
            self.assertEqual(len(seg["words"]), 2)
            self.assertAlmostEqual(seg["words"][0]["start"], seg["start"])
            self.assertAlmostEqual(seg["words"][-1]["end"], seg["end"])

    def test_translation_partial_keeps_failed_segments(self):
        segments = [_segment(0.0, 5.0, "hello world"),
                    _segment(6.0, 11.0, "goodbye world")]

        def fake_translate(text, source, target):
            return "ہیلو دنیا" if text == "hello world" else None

        with mock.patch.object(muse_worker, "_mymemory_translate",
                               side_effect=fake_translate):
            out, info = muse_worker.translate_segments(
                segments, "ur", source_language="english")
        self.assertEqual(info["status"], "partial")
        self.assertEqual(info["translated"], 1)
        self.assertEqual(info["failed"], 1)
        self.assertEqual(out[0]["text"], "ہیلو دنیا")
        self.assertEqual(out[1]["text"], "goodbye world")

    def test_translation_skips_same_language(self):
        segments = [_segment(0.0, 5.0, "hello world")]
        with mock.patch.object(muse_worker, "_mymemory_translate",
                               side_effect=AssertionError("must not call")):
            out, info = muse_worker.translate_segments(
                segments, "en", source_language="english")
        self.assertEqual(info["status"], "same")
        self.assertIs(out, segments)

    # --- Multi-ratio export ---

    def test_export_ratios_single_ratio_no_forced_916(self):
        # Batch 13 (parent fix): one ratio in, same ratio out — 9:16
        # is NO LONGER force-included.
        self.assertEqual(muse_worker.export_ratios({}), ["9:16"])
        self.assertEqual(
            muse_worker.export_ratios(
                {"aspect_ratio": "16:9", "export_ratios": ["16:9"]}),
            ["16:9"])
        self.assertEqual(
            muse_worker.export_ratios(
                {"aspect_ratio": "4:5", "export_ratios": ["4:5"]}),
            ["4:5"])
        self.assertEqual(
            muse_worker.export_ratios(
                {"aspect_ratio": "1:1", "export_ratios": ["16:9"]}),
            ["1:1", "16:9"])
        # Unknown ratios are dropped; duplicates collapse.
        self.assertEqual(
            muse_worker.export_ratios(
                {"aspect_ratio": "9:16",
                 "export_ratios": ["1:1", "1:1", "4:3"]}),
            ["9:16", "1:1"])
        # A bare string (a sloppy client) still works.
        self.assertEqual(
            muse_worker.export_ratios(
                {"aspect_ratio": "9:16", "export_ratios": "1:1"}),
            ["9:16", "1:1"])

    def test_windows_per_ratio_cap(self):
        # 50-clip total cap: 3 ratios -> 16 windows (48 clips).
        self.assertEqual(
            muse_worker.windows_per_ratio(
                30, ["9:16", "1:1", "16:9"]), 16)
        self.assertEqual(
            muse_worker.windows_per_ratio(3, ["9:16", "1:1"]), 3)

    # --- Batch 11 export tiers ---

    def test_capped_target_size_free_720p(self):
        # The "p" number is the SHORT side: 720x1280 for 9:16,
        # 1280x720 for 16:9, 720x720 for 1:1, 720x900 for 4:5.
        self.assertEqual(
            muse_worker.capped_target_size("9:16", 720), (720, 1280))
        self.assertEqual(
            muse_worker.capped_target_size("16:9", 720), (1280, 720))
        self.assertEqual(
            muse_worker.capped_target_size("1:1", 720), (720, 720))
        self.assertEqual(
            muse_worker.capped_target_size("4:5", 720), (720, 900))

    def test_capped_target_size_paid_1080p_is_full(self):
        self.assertEqual(
            muse_worker.capped_target_size("9:16", 1080), (1080, 1920))
        self.assertEqual(
            muse_worker.capped_target_size("16:9", 1080), (1920, 1080))

    def test_capped_target_size_missing_or_high_cap_is_full(self):
        # Jobs made before Batch 11 carry no cap: full size.
        self.assertEqual(
            muse_worker.capped_target_size("9:16", None), (1080, 1920))
        # A junk value never breaks the render either.
        self.assertEqual(
            muse_worker.capped_target_size("9:16", "bogus"), (1080, 1920))
        # Batch 23: 2160 IS a real tier now, so a 2160 cap renders
        # the 4K target. A cap above the top tier never upscales
        # past it.
        self.assertEqual(
            muse_worker.capped_target_size("9:16", 2160), (2160, 3840))
        self.assertEqual(
            muse_worker.capped_target_size("9:16", 4320), (2160, 3840))

    def test_export_maxrate_follows_tier(self):
        # 1080p keeps the Batch 2 16 Mbps ceiling; 720p halves it.
        # CRF 18 is untouched by the tier (checked in render_clip).
        self.assertEqual(
            muse_worker.export_maxrate(1080), ("16000k", "32000k"))
        self.assertEqual(
            muse_worker.export_maxrate(None), ("16000k", "32000k"))
        self.assertEqual(
            muse_worker.export_maxrate(720), ("8000k", "16000k"))
        self.assertEqual(muse_worker.windows_per_ratio(30, ["9:16"]), 30)

    def test_multi_ratio_renders_two_ratios(self):
        # The same window renders in 9:16 AND 1:1 with the new word_zoom
        # style and face tracking ON: each ratio gets the right
        # resolution, the promised duration, and its own thumbnail.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            self._make_clip(src, 10)
            words = [(0.5 + i * 0.5, 0.9 + i * 0.5, w)
                     for i, w in enumerate(
                         ["zoom", "in", "on", "the", "tower", "now"])]
            segments = [self._manual_segment(0.0, 5.0, words)]
            info = muse_worker.probe_summary(src)
            for ratio, expected in (("9:16", (1080, 1920)),
                                    ("1:1", (1080, 1080))):
                settings = _settings(
                    aspect_ratio=ratio, layout="center_crop",
                    captions_enabled=True, caption_style="word_zoom",
                    duration_mode="maximum", duration_seconds=5,
                    face_tracking=True)
                clip_dict = {"start": 0.0, "end": 5.0}
                out = tmp / f"out_{ratio.replace(':', 'x')}.mp4"
                muse_worker.render_clip(src, clip_dict, settings, segments,
                                        out, info, tmp)
                rendered = muse_worker.probe_summary(out)
                self.assertEqual((rendered["width"], rendered["height"]),
                                 expected, f"ratio {ratio}")
                self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.4)
                thumb = muse_worker.extract_thumbnail(
                    out, tmp / f"thumb_{ratio.replace(':', 'x')}.jpg",
                    at_seconds=1.0)
                self.assertTrue(thumb.exists())
                self.assertGreater(thumb.stat().st_size, 0)

    # --- Ready note (Batch 3 lines) ---

    def test_ready_note_reports_batch3_extras(self):
        note = muse_worker._ready_note(
            [{"signals": []}], 1, [], rendered=[{"_batch1_stats": {}}],
            extra=["Beat sync: 2 of 3 zoom moment(s) snapped to beats; "
                   "1 of 1 clip start(s) aligned to beats.",
                   "Captions translated to Urdu.",
                   "Exported in 2 ratios — 9:16, 1:1 (2 clips total)."])
        self.assertIn("Beat sync: 2 of 3 zoom moment(s) snapped", note)
        self.assertIn("Captions translated to Urdu.", note)
        self.assertIn("Exported in 2 ratios", note)
        # A full-count job with no extras still gets no note.
        self.assertIsNone(muse_worker._ready_note(
            [{"signals": []}], 1, [], rendered=[{"_batch1_stats": {}}]))


class Batch4Tests(unittest.TestCase):
    """Batch 4 (2026-11-25): title + hashtag suggestions, logo overlay,
    thumbnail-picker candidates, and the API plumbing for them."""

    def _fixture_segments(self):
        # Real words from a gardening talk — the derivation must use
        # THESE words, never canned output.
        return [
            _segment(0.0, 8.0,
                     "Growing tomatoes at home is easier than you think."),
            _segment(8.0, 16.0,
                     "Tomatoes need six hours of sunlight and regular watering "
                     "every single day."),
            _segment(16.0, 24.0,
                     "Water your tomatoes in the morning so the leaves stay dry."),
            _segment(24.0, 32.0,
                     "My garden tomatoes taste better than anything from the shop."),
        ]

    # --- Title + hashtags ---

    def test_derive_title_hashtags_from_fixture_transcript(self):
        title, tags = muse_worker.derive_title_hashtags(
            self._fixture_segments(), 120.0)
        self.assertIsNotNone(title)
        # The title is a phrase from the fixture itself.
        self.assertIn("tomato", title.lower())
        self.assertLessEqual(len(title), 60)
        # Hashtags: lowercase, #prefixed, deduped, real content words.
        self.assertGreaterEqual(len(tags), 1)
        self.assertLessEqual(len(tags), 8)
        self.assertEqual(len(tags), len(set(tags)))
        for tag in tags:
            self.assertTrue(tag.startswith("#"), tag)
            self.assertEqual(tag, tag.lower())
            self.assertLessEqual(len(tag), 21)
        self.assertIn("#tomatoes", tags)
        # Stopwords never become hashtags.
        for tag in tags:
            self.assertNotIn(tag, {"#the", "#and", "#your", "#than", "#you"})

    def test_derive_title_hashtags_empty_transcript(self):
        title, tags = muse_worker.derive_title_hashtags([], 120.0)
        self.assertIsNone(title)
        self.assertEqual(tags, [])

    def test_derive_title_hashtags_whisper_style_words(self):
        # Regression (Job #44): real Whisper words carry a leading
        # space (" Come") and the raw words must still yield hashtags
        # — the first build read them raw and returned 0 tags.
        segments = [
            {"start": 0.0, "end": 8.0,
             "text": "Growing tomatoes at home is easier than you think.",
             "words": [
                 {"word": " Growing", "start": 0.0, "end": 0.5},
                 {"word": " tomatoes", "start": 0.5, "end": 1.0},
                 {"word": " at", "start": 1.0, "end": 1.2},
                 {"word": " home", "start": 1.2, "end": 1.6},
                 {"word": " is", "start": 1.6, "end": 1.8},
                 {"word": " easier", "start": 1.8, "end": 2.2},
                 {"word": " than", "start": 2.2, "end": 2.4},
                 {"word": " you", "start": 2.4, "end": 2.6},
                 {"word": " think.", "start": 2.6, "end": 3.0},
                 {"word": " Tomatoes", "start": 3.0, "end": 3.5},
                 {"word": " tomatoes", "start": 3.5, "end": 4.0},
                 {"word": " tomatoes.", "start": 4.0, "end": 4.5},
             ]},
        ]
        title, tags = muse_worker.derive_title_hashtags(segments, 120.0)
        self.assertIsNotNone(title)
        # A title is not a sentence — no trailing period.
        self.assertFalse(title.endswith("."))
        self.assertIn("#tomatoes", tags)
        self.assertGreaterEqual(len(tags), 2)
        for tag in tags:
            self.assertTrue(tag.startswith("#"))
            self.assertNotIn(" ", tag)

    def test_derive_title_hashtags_silent_segments(self):
        # Segments with no words at all (a silent source that still
        # produced empty segments) — no suggestions, honestly.
        title, tags = muse_worker.derive_title_hashtags(
            [{"start": 0.0, "end": 5.0, "text": "", "words": []}], 60.0)
        self.assertIsNone(title)
        self.assertEqual(tags, [])

    def test_derive_title_hashtags_near_silent_source(self):
        # Job 24 (live, 2026-11-30): a nearly silent source — ONE
        # transcript segment, a handful of words — produced a
        # suggested title of just "By". Below the minimum-words
        # floor the derivation returns nothing, never a fragment.
        thin = [_segment(0.0, 5.0, "And by this")]
        title, tags = muse_worker.derive_title_hashtags(thin, 60.0)
        self.assertIsNone(title)
        self.assertEqual(tags, [])
        # Same for one clip's own window.
        title, tags = muse_worker.derive_clip_title_hashtags(thin, 0.0, 5.0)
        self.assertIsNone(title)
        self.assertEqual(tags, [])
        # And the on-screen headline: 'BY' must never burn.
        self.assertIsNone(muse_worker.derive_on_screen_text(
            {"start": 0.0, "end": 5.0}, thin, {}))

    def test_top_hashtags_drop_generic_filler(self):
        # Job 25 clip 1 (live, 2026-12-02): the old tags were raw
        # transcript words — #story #started #long #ago #feel
        # #things #cannot #explained. None of those is a topic.
        segs = [
            _segment(14.5, 17.5, "The story started long ago."),
            _segment(19.7, 23.1,
                     "Don't you feel that there are things "
                     "that cannot be explained?"),
            _segment(24.5, 28.5, "How should I go?"),
            _segment(29.5, 32.6,
                     "If you need me to do this, I will. "
                     "And we'll go with you."),
        ]
        _title, tags = muse_worker.derive_clip_title_hashtags(segs, 14.5, 34.5)
        for filler in ("#story", "#started", "#long", "#ago", "#feel",
                       "#things", "#cannot", "#explained", "#need"):
            self.assertNotIn(filler, tags, tags)
        self.assertLessEqual(len(tags), 8)
        self.assertEqual(len(tags), len(set(tags)))

    def test_top_hashtags_boost_title_words(self):
        # A word from the clip's own title outranks a more frequent
        # plain word — tags stay about what the clip is about.
        # (Words are _clip_words-style: whitespace already stripped.)
        words = [
            {"word": "battery", "start": 0.0, "end": 0.5},
            {"word": "battery", "start": 0.5, "end": 1.0},
            {"word": "battery", "start": 1.0, "end": 1.5},
            {"word": "laptop", "start": 1.5, "end": 2.0},
            {"word": "drains", "start": 2.0, "end": 2.5},
        ]
        tags = muse_worker._top_hashtags(words, boost=frozenset({"laptop"}))
        self.assertEqual(tags[0], "#laptop")
        self.assertIn("#battery", tags)

    def test_top_hashtags_never_invent_and_cap_at_eight(self):
        # Only the window's own words, de-duplicated, at most 8.
        segs = [
            _segment(0.0, 10.0,
                     "tomatoes garden sunlight watering morning leaves "
                     "harvest soil seeds sprout vines peppers basil"),
        ]
        _title, tags = muse_worker.derive_clip_title_hashtags(segs, 0.0, 10.0)
        self.assertLessEqual(len(tags), 8)
        self.assertEqual(len(tags), len(set(tags)))
        for tag in tags:
            self.assertTrue(tag.startswith("#"))
            self.assertNotIn(" ", tag)

    def test_headline_needs_two_content_words(self):
        # One content word repeated is still a fragment.
        segs = [_segment(0.0, 20.0, "By by by by by")]
        self.assertIsNone(muse_worker.derive_on_screen_text(
            {"start": 0.0, "end": 20.0}, segs, {}))
        # Two content words is a real headline.
        segs = [_segment(0.0, 20.0,
                         "Buy this now, the deal ends tonight for everyone.")]
        headline = muse_worker.derive_on_screen_text(
            {"start": 0.0, "end": 20.0}, segs, {})
        self.assertIsNotNone(headline)
        self.assertGreaterEqual(len(headline.split()), 2)

    # --- Logo overlay ---

    def _make_clip(self, path, duration=4, color="green", size="360x640"):
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c={color}:s={size}:d={duration}:r=30",
               "-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def _make_logo(self, path, color="red", size="120x60"):
        # A real PNG logo made with ffmpeg — not copied from anywhere.
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i", f"color=c={color}:s={size}:d=1:r=1",
               "-frames:v", "1", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def _corner_rgb(self, image_path, corner):
        """Average RGB of one corner of an image, via ffmpeg (no PIL).
        The logo is 12% of the 360px clip width (~43px) with a 12px
        margin, so it occupies x 305–348, y 606–628 — the bottom-right
        crop sits fully inside it; the top-left crop is plain clip."""
        crop = "crop=30:15:310:610" if corner == "bottom_right" else "crop=40:40:10:10"
        proc = subprocess.run(
            [muse_worker.FFMPEG, "-v", "error", "-i", str(image_path),
             "-vf", f"{crop},scale=1:1", "-f", "rawvideo",
             "-pix_fmt", "rgb24", "-"],
            capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(len(proc.stdout), 3)
        return tuple(proc.stdout)

    def test_logo_overlay_places_red_pixels_bottom_right(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            logo = tmp / "logo.png"
            self._make_clip(clip)
            self._make_logo(logo)
            out, applied = muse_worker.apply_logo_overlay(
                clip, logo, tmp / "logoed.mp4")
            self.assertTrue(applied)
            self.assertNotEqual(out, clip)
            info = muse_worker.probe_summary(out)
            self.assertAlmostEqual(info["duration"], 4.0, delta=0.5)
            self.assertTrue(info["has_audio"])
            frame = muse_worker.extract_thumbnail(out, tmp / "frame.jpg",
                                                  at_seconds=2.0)
            self.assertIsNotNone(frame)
            r, g, _b = self._corner_rgb(frame, "bottom_right")
            # The red logo sits bottom-right; the green clip is elsewhere.
            self.assertGreater(r, 150)
            self.assertLess(g, 100)
            r2, g2, _b2 = self._corner_rgb(frame, "top_left")
            self.assertGreater(g2, r2)  # untouched green clip corner

    def test_logo_overlay_missing_logo_returns_original(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            self._make_clip(clip)
            out, applied = muse_worker.apply_logo_overlay(
                clip, tmp / "nope.png", tmp / "logoed.mp4")
            self.assertFalse(applied)
            self.assertEqual(out, clip)

    def test_logo_overlay_garbage_image_returns_original(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            self._make_clip(clip)
            bad = tmp / "bad.png"
            bad.write_bytes(b"this is not an image at all")
            out, applied = muse_worker.apply_logo_overlay(
                clip, bad, tmp / "logoed.mp4")
            self.assertFalse(applied)
            self.assertEqual(out, clip)

    # --- Thumbnail candidates ---

    def test_thumbnail_candidates_three_distinct_frames(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            # testsrc frames change over time, so three frames taken at
            # 10/50/90% of the duration must differ from each other.
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi", "-i",
                   "testsrc=duration=10:size=360x640:rate=30",
                   "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                   "-pix_fmt", "yuv420p", str(clip)]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            cands = muse_worker.extract_thumbnail_candidates(
                clip, tmp, "cand", 10.0)
            self.assertEqual(len(cands), 3)
            for cand in cands:
                self.assertTrue(Path(cand).exists())
                self.assertGreater(Path(cand).stat().st_size, 0)
            # Three different moments in the clip — three different frames.
            hashes = {Path(c).read_bytes() for c in cands}
            self.assertEqual(len(hashes), 3)

    def test_thumbnail_candidates_missing_clip_returns_empty(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            cands = muse_worker.extract_thumbnail_candidates(
                tmp / "nope.mp4", tmp, "cand", 10.0)
            self.assertEqual(cands, [])

    # --- API plumbing: suggestions + candidates ---

    def test_set_status_sends_suggestions(self):
        captured = {}

        class FakeResp:
            status_code = 200
            text = "{}"

            def json(self):
                return {"id": 1}

        class FakeRequests:
            def request(self, method, url, headers=None, **kwargs):
                captured["json"] = kwargs.get("json")
                return FakeResp()

        api = muse_worker.JobApi("test-key")
        api._requests = FakeRequests()
        api.set_status(1, "Ready", title_suggestion="Tomatoes At Home",
                       hashtags=["#tomatoes", "#garden"])
        self.assertEqual(captured["json"]["title_suggestion"], "Tomatoes At Home")
        self.assertEqual(captured["json"]["hashtags"],
                         ["#tomatoes", "#garden"])
        # Absent suggestions send nothing — older behaviour unchanged.
        api.set_status(1, "Processing", stage="rendering")
        self.assertNotIn("title_suggestion", captured["json"])
        self.assertNotIn("hashtags", captured["json"])

    def test_upload_clip_sends_candidates(self):
        captured = {}

        class FakeResp:
            status_code = 201
            text = "{}"

            def json(self):
                return {"clip": {"id": 7}}

        class FakeRequests:
            def request(self, method, url, headers=None, **kwargs):
                captured["files"] = kwargs.get("files")
                return FakeResp()

        api = muse_worker.JobApi("test-key")
        api._requests = FakeRequests()
        with tempfile.TemporaryDirectory() as tmp:
            clip_path = Path(tmp) / "clip_01.mp4"
            clip_path.write_bytes(b"fake mp4")
            cands = []
            for i in range(3):
                p = Path(tmp) / f"cand_{i}.jpg"
                p.write_bytes(b"fake jpg")
                cands.append(p)
            api.upload_clip(1, clip_path, {"title": "Clip 1"},
                            candidates=cands)
        files = captured["files"]
        self.assertIn("candidate_1", files)
        self.assertIn("candidate_2", files)
        self.assertIn("candidate_3", files)
        # Missing files are skipped, never sent as empty fields.
        with tempfile.TemporaryDirectory() as tmp:
            clip_path = Path(tmp) / "clip_01.mp4"
            clip_path.write_bytes(b"fake mp4")
            api.upload_clip(1, clip_path, {"title": "Clip 1"},
                            candidates=[Path(tmp) / "gone.jpg"])
        self.assertNotIn("candidate_1", captured["files"])


class Batch5Tests(unittest.TestCase):
    """Batch 5 (2026-11-25): strip TMX/HTML tags from MyMemory
    translations (Job #16's transcript showed `<bpt i="0" x="0"/>`
    verbatim)."""

    def _fake_response(self, translated_text: str):
        body = json.dumps({
            "responseData": {"translatedText": translated_text},
            "responseStatus": 200}).encode()
        resp = mock.MagicMock()
        resp.read.return_value = body
        resp.__enter__.return_value = resp
        resp.__exit__.return_value = False
        return resp

    def test_tmx_tags_stripped_from_translation(self):
        # The exact shape Job #16 showed: TMX tags around real words.
        tagged = ('<bpt i="0" x="0"/> آپ ایک بار بنا سکتے ہیں '
                  '<ept i="0" x="0"/> <bpt i="1" x="1"/> موسیقی سن سکتے ہیں')
        with mock.patch.object(muse_worker.urllib.request, "urlopen",
                               return_value=self._fake_response(tagged)):
            got = muse_worker._mymemory_translate(
                "you can make it once", "en", "ur")
        self.assertIsNotNone(got)
        assert got is not None
        self.assertNotIn("<", got)
        self.assertNotIn("bpt", got)
        self.assertIn("آپ ایک بار بنا سکتے ہیں", got)
        self.assertIn("موسیقی سن سکتے ہیں", got)
        # No leftover double spaces where tags were removed.
        self.assertNotIn("  ", got)

    def test_translation_of_only_tags_is_a_failure(self):
        with mock.patch.object(muse_worker.urllib.request, "urlopen",
                               return_value=self._fake_response(
                                   '<bpt i="0" x="0"/><ept i="0" x="0"/>')):
            got = muse_worker._mymemory_translate(
                "hello world", "en", "ur")
        self.assertIsNone(got)

    def test_clean_translation_passes_through_unchanged(self):
        with mock.patch.object(muse_worker.urllib.request, "urlopen",
                               return_value=self._fake_response("ہیلو دنیا")):
            got = muse_worker._mymemory_translate(
                "hello world", "en", "ur")
        self.assertEqual(got, "ہیلو دنیا")

    def test_translate_segments_strips_tags_end_to_end(self):
        segments = [_segment(0.0, 5.0, "hello world")]
        tagged = '<bpt i="0" x="0"/> ہیلو دنیا'
        with mock.patch.object(muse_worker.urllib.request, "urlopen",
                               return_value=self._fake_response(tagged)):
            out, info = muse_worker.translate_segments(
                segments, "ur", source_language="english")
        self.assertEqual(info["status"], "ok")
        self.assertEqual(out[0]["text"], "ہیلو دنیا")
        self.assertNotIn("<", out[0]["text"])


class Batch6Tests(unittest.TestCase):
    """Batch 6 (2026-11-25): caption quality — real font measurement,
    caption safe zone, word-perfect timing, phrase-boundary wrapping,
    three platform caption styles."""

    NEW_STYLES = ["tiktok_bold", "reels_clean", "shorts_minimal"]

    def _words_at(self, pairs):
        return [{"start": s, "end": e, "word": w} for s, e, w in pairs]

    def _manual_segment(self, start, end, pairs):
        words = self._words_at(pairs)
        return {"start": start, "end": end,
                "text": " ".join(w[2] for w in pairs), "words": words}

    @staticmethod
    def _ass_seconds(stamp: str) -> float:
        h, m, rest = stamp.split(":")
        s, cs = rest.split(".")
        return int(h) * 3600 + int(m) * 60 + int(s) + int(cs) / 100

    def _dialogue_events(self, text: str):
        events = []
        for line in text.splitlines():
            m = re.match(
                r"Dialogue: 0,(\d+:\d\d:\d\d\.\d\d),"
                r"(\d+:\d\d:\d\d\.\d\d),(\w+),,0,0,0,,(.*)$", line)
            if m:
                events.append((self._ass_seconds(m.group(1)),
                               self._ass_seconds(m.group(2)),
                               m.group(3), m.group(4)))
        return events

    # --- Real font measurement ---

    def test_measured_width_is_real_and_fallback_works(self):
        # The 28-letter word: the old estimator said 1398px at fs 96;
        # DejaVu Sans Bold really measures 1643px (2% safety included).
        # The estimator UNDER-measured it — which is why the old fit
        # (fs 65) still overflowed the margin.
        self.assertAlmostEqual(
            muse_worker._estimate_text_width_px(
                "antidisestablishmentarianism", 96), 1397.76, places=1)
        self.assertAlmostEqual(
            muse_worker._measure_text_width_px(
                "antidisestablishmentarianism", 96), 1643.4, delta=2.0)
        self.assertIsNotNone(muse_worker._load_measure_font())
        # No Pillow / no font: the estimator is the fallback, so a
        # machine without either still renders (just less precisely).
        with mock.patch.object(muse_worker, "_load_measure_font",
                               return_value=None):
            self.assertAlmostEqual(
                muse_worker._measure_text_width_px(
                    "antidisestablishmentarianism", 96), 1397.76, places=1)

    # --- Caption safe zone ---

    def test_safe_zone_caps_width_and_shifts_margins(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            segments = [_segment(10.0, 20.0, "climb the tower")]
            # ON (default): 9:16 — right margin reserves 22% of the
            # width (197 = int(1080*0.22) - 40), so the caption block
            # is the left ~78% of the frame, centred at ~43%.
            path = tmp / "on.ass"
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       864, 1080, 1920, "split")
            self.assertIn(",8,40,197,816,1", path.read_text())
            # OFF: the old 40px margins on both sides.
            path = tmp / "off.ass"
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       864, 1080, 1920, "split",
                                       caption_safe_zone=False)
            self.assertIn(",8,40,40,816,1", path.read_text())
            # 16:9 — right margin 382 (= int(1920*0.22) - 40).
            path = tmp / "wide.ass"
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       None, 1920, 1080, "center_crop")
            self.assertIn(",2,40,382,140,1", path.read_text())
            # 1:1 — same margins as 9:16 (both are 1080 wide).
            path = tmp / "square.ass"
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       None, 1080, 1080, "center_crop")
            self.assertIn(",2,40,197,140,1", path.read_text())

    def test_safe_zone_fit_uses_the_safe_width(self):
        # The 28-letter word under the safe zone (max 822px at 9:16)
        # fits to fs 51 (96 * 822 / 1524) — not 56 (the full-frame
        # fit), because the fit width is the safe area. Batch 9: the
        # Punchy font is Noto Sans Black now (1524px at fs 96), not
        # DejaVu Sans Bold (1643px, fs 48) — the width, not the
        # logic, changed.
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "safe-fit.ass"
            segments = [_segment(10.0, 20.0, "antidisestablishmentarianism")]
            muse_worker.write_clip_ass(segments, 10.0, 40.0, "punchy", path,
                                       864, 1080, 1920, "split")
            self.assertIn("{\\fs51}", path.read_text())

    # --- Word-perfect timing ---

    def test_karaoke_durations_match_word_durations(self):
        # Varied durations, including a 50ms word: the old max(10, ...)
        # floor forced every short word's fill to last 100ms. \k is
        # centisecond precision by format, so the values must match
        # round(duration * 100) exactly.
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "karaoke.ass"
            segments = [self._manual_segment(0.0, 5.0, [
                (0.50, 0.55, "go"), (0.60, 1.00, "now"),
                (1.10, 1.34, "fast")])]
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 0.0, 5.0, "karaoke", path, 864, 1080, 1920, "split"))
            text = path.read_text()
            self.assertIn("{\\k5}go", text)
            self.assertIn("{\\k40}now", text)
            self.assertIn("{\\k24}fast", text)
            # The event starts exactly at the first word's start.
            events = self._dialogue_events(text)
            self.assertEqual(len(events), 1)
            self.assertAlmostEqual(events[0][0], 0.50, delta=0.01)

    def test_word_events_start_at_word_starts(self):
        # Word-at-a-time styles: each event must start at its word's
        # Whisper start within ±10ms (ASS centisecond rounding is the
        # only error allowed — no 100ms rounding anywhere).
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "wordpop.ass"
            segments = [self._manual_segment(0.0, 5.0, [
                (0.512, 0.712, "go"), (1.007, 1.207, "now"),
                (1.500, 1.700, "fast")])]
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 0.0, 5.0, "word_pop", path, 864, 1080, 1920, "split"))
            events = self._dialogue_events(path.read_text())
            self.assertEqual(len(events), 3)
            for event, want in zip(events, (0.512, 1.007, 1.500)):
                self.assertAlmostEqual(event[0], want, delta=0.011)

    # --- Phrase-boundary wrapping ---

    def test_phrase_chunking_breaks_only_at_boundaries(self):
        # Punctuated speech: breaks after the comma, before "and",
        # before "so" — never mid-phrase. The old chunker cut at 4
        # words wherever the count ran out ("we went to the | club").
        words = self._words_at([
            (0.0, 0.35, "we"), (0.4, 0.75, "went"), (0.8, 1.15, "to"),
            (1.2, 1.55, "the"), (1.6, 1.95, "club,"),
            (2.0, 2.35, "and"), (2.4, 2.75, "we"), (2.8, 3.15, "danced"),
            (3.2, 3.55, "all"), (3.6, 3.95, "night"),
            (4.0, 4.35, "so"), (4.4, 4.75, "it"), (4.8, 5.15, "was"),
            (5.2, 5.55, "amazing."),
        ])
        phrases = muse_worker._group_phrases(words)
        self.assertEqual(
            [[" ".join(w["word"] for w in p)] for p in phrases],
            [["we went to the club,"], ["and we danced all night"],
             ["so it was amazing."]])
        # Same boundaries for plain text (the no-timings fallback).
        self.assertEqual(
            muse_worker._split_text_phrases(
                "we went to the club, and we danced all night so it was amazing."),
            [["we", "went", "to", "the", "club,"],
             ["and", "we", "danced", "all", "night"],
             ["so", "it", "was", "amazing."]])
        # Run-on speech with no punctuation at all still chunks — the
        # 6-word cap is the last resort, and no chunk exceeds it.
        run_on = self._words_at([
            (i * 0.4, i * 0.4 + 0.35, w) for i, w in enumerate(
                "one two three four five six seven eight nine ten".split())])
        chunks = muse_worker._group_phrases(run_on)
        self.assertEqual([len(c) for c in chunks], [6, 4])

    def test_phrase_lines_split_at_boundary_and_balance(self):
        # "and we danced all night" (1323px at fs 96 with the DejaVu
        # estimator) does not fit the 822px safe width: it splits
        # into two lines at the middle (no comma/conjunction inside
        # to split on). Batch 9: the Punchy font is Noto Sans Black
        # now — the longest line ("danced all night", 812px at fs 96)
        # fits the safe width at full size, so the end-to-end event
        # carries NO \fs override (DejaVu measured the same line at
        # 892px -> fs 88); the split itself is unchanged.
        words = self._words_at([
            (0.0, 0.35, "and"), (0.4, 0.75, "we"), (0.8, 1.15, "danced"),
            (1.2, 1.55, "all"), (1.6, 1.95, "night")])
        lines = muse_worker._phrase_lines(
            [{"word": w["word"], "start": w["start"], "end": w["end"]}
             for w in words], 96, 822)
        self.assertEqual(
            [[w["word"] for w in line] for line in lines],
            [["and", "we"], ["danced", "all", "night"]])
        # A phrase WITH a comma splits at the comma, not the middle.
        comma_words = self._words_at([
            (0.0, 0.35, "we"), (0.4, 0.75, "went"), (0.8, 1.15, "to"),
            (1.2, 1.55, "the"), (1.6, 1.95, "club,"),
            (2.0, 2.35, "and"), (2.4, 2.75, "we"), (2.8, 3.15, "danced")])
        lines = muse_worker._phrase_lines(comma_words, 96, 500)
        self.assertEqual(
            [[w["word"] for w in line] for line in lines],
            [["we", "went", "to", "the", "club,"],
             ["and", "we", "danced"]])
        # End to end: the punchy event for the 5-word phrase carries
        # ONE line break (two lines, never more) and no \fs override —
        # the longest line fits the safe width at full size with the
        # Batch 9 Punchy font (see the comment above).
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "lines.ass"
            segments = [self._manual_segment(0.0, 5.0, [
                (0.0, 0.35, "and"), (0.4, 0.75, "we"),
                (0.8, 1.15, "danced"), (1.2, 1.55, "all"),
                (1.6, 1.95, "night")])]
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 0.0, 5.0, "punchy", path, 864, 1080, 1920, "split"))
            events = self._dialogue_events(path.read_text())
            self.assertEqual(len(events), 1)
            self.assertEqual(events[0][3].count("\\N"), 1)
            self.assertNotIn("{\\fs", events[0][3])

    # --- Three platform styles ---

    def test_new_platform_styles_in_dict(self):
        for style in self.NEW_STYLES:
            self.assertIn(style, muse_worker.CAPTION_STYLES)
        self.assertEqual(len(muse_worker.CAPTION_STYLES), 25)

    def test_new_platform_styles_render_distinct_ass(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            texts = {}
            for style in self.NEW_STYLES:
                segments = [self._manual_segment(
                    0.0, 5.0, [(0.5, 0.9, "hello"), (1.0, 1.4, "brave"),
                               (1.5, 1.9, "new"), (2.0, 2.4, "world")])]
                path = tmp / f"{style}.ass"
                self.assertTrue(muse_worker.write_clip_ass(
                    segments, 0.0, 5.0, style, path, 864, 1080, 1920, "split"))
                texts[style] = path.read_text()
            # Each style's file differs from the others.
            self.assertEqual(len(set(texts.values())), 3)
            # tiktok_bold: phrase-based, bigger (fs 104), pops the
            # whole phrase in, keyword in yellow.
            self.assertIn("Style: TikTokBold,Noto Sans ExtraCondensed,104,", texts["tiktok_bold"])
            self.assertIn("\\fscx108\\fscy108\\t(0,120,\\fscx100\\fscy100)",
                          texts["tiktok_bold"])
            self.assertIn("\\1c&H00FFFF&", texts["tiktok_bold"])
            # reels_clean: smaller (fs 84), outline 2, soft shadow 1.
            self.assertIn("Style: ReelsClean,DejaVu Sans,84,", texts["reels_clean"])
            self.assertIn(",1,2,1,8,", texts["reels_clean"])
            # shorts_minimal: smallest (fs 72), outline 1, no shadow.
            self.assertIn("Style: ShortsMinimal,DejaVu Serif,72,", texts["shorts_minimal"])
            self.assertIn(",1,1,0,8,", texts["shorts_minimal"])

    def test_tiktok_bold_two_line_phrase_burns_through_real_ffmpeg(self):
        # The riskiest Batch 6 burn: a 2-line phrase event (with \N)
        # plus the pop transform must survive a real subtitles burn.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi", "-i", "color=c=green:s=640x360:d=5:r=30",
                   "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
                   "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                   "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                   "-shortest", str(src)]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            words = [(0.5 + i * 0.4, 0.85 + i * 0.4, w) for i, w in
                     enumerate(["and", "we", "danced", "all", "night"])]
            segments = [self._manual_segment(0.0, 5.0, words)]
            settings = _settings(layout="center_crop", captions_enabled=True,
                                 caption_style="tiktok_bold",
                                 duration_mode="maximum", duration_seconds=5)
            out = tmp / "out.mp4"
            info = muse_worker.probe_summary(src)
            muse_worker.render_clip(src, {"start": 0.0, "end": 5.0},
                                    settings, segments, out, info, tmp)
            rendered = muse_worker.probe_summary(out)
            self.assertEqual((rendered["width"], rendered["height"]),
                             (1080, 1920))
            self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.4)


class Batch7Tests(unittest.TestCase):
    """Batch 7 (2026-11-25): on-screen text for the whole clip —
    persistent headline, entrance animation, Follow end card, keyword
    pop-ups, lower-third tag, animated progress bar."""

    def _words_at(self, pairs):
        return [{"start": s, "end": e, "word": w} for s, e, w in pairs]

    def _manual_segment(self, start, end, pairs):
        words = self._words_at(pairs)
        return {"start": start, "end": end,
                "text": " ".join(w[2] for w in pairs), "words": words}

    @staticmethod
    def _ass_seconds(stamp: str) -> float:
        h, m, rest = stamp.split(":")
        s, cs = rest.split(".")
        return int(h) * 3600 + int(m) * 60 + int(s) + int(cs) / 100

    def _dialogue_events(self, text: str):
        events = []
        for line in text.splitlines():
            m = re.match(
                r"Dialogue: 0,(\d+:\d\d:\d\d\.\d\d),"
                r"(\d+:\d\d:\d\d\.\d\d),(\w+),,0,0,0,,(.*)$", line)
            if m:
                events.append((self._ass_seconds(m.group(1)),
                               self._ass_seconds(m.group(2)),
                               m.group(3), m.group(4)))
        return events

    def _headline_ass(self, path, **kwargs):
        kwargs.setdefault("text", "WIN THE PS5 TODAY")
        kwargs.setdefault("duration", 20.0)
        self.assertTrue(muse_worker.write_headline_ass(
            kwargs.pop("text"), kwargs.pop("duration"), path,
            1080, 1920, **kwargs))
        return self._dialogue_events(path.read_text())

    # --- Persistent headline ---

    def test_persistent_headline_spans_full_clip(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "persistent.ass"
            events = self._headline_ass(path, persistent=True)
            headline = [e for e in events if e[2] == "Headline"]
            self.assertEqual(len(headline), 1)
            self.assertEqual((headline[0][0], headline[0][1]), (0.0, 20.0))

    def test_headline_still_4s_when_not_persistent(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "short.ass"
            events = self._headline_ass(path)
            headline = [e for e in events if e[2] == "Headline"]
            self.assertEqual((headline[0][0], headline[0][1]), (0.0, 4.0))

    # --- Entrance animation ---

    def test_animation_tags_present_only_when_set(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            path = tmp / "slide.ass"
            self._headline_ass(path, animation="slide")
            self.assertIn("\\move(540,30,540,120,0,300)",
                          path.read_text())
            path = tmp / "fade.ass"
            self._headline_ass(path, animation="fade")
            self.assertIn("\\fad(300,0)", path.read_text())
            path = tmp / "pop.ass"
            self._headline_ass(path, animation="pop")
            self.assertIn("\\fscx60\\fscy60\\t(0,150,\\fscx100\\fscy100)",
                          path.read_text())
            path = tmp / "none.ass"
            self._headline_ass(path, animation="none")
            text = path.read_text()
            self.assertNotIn("\\move(", text)
            self.assertNotIn("\\fad(", text)
            self.assertNotIn("\\fscx60", text)
            # Unknown animation falls back to none.
            path = tmp / "bad.ass"
            self._headline_ass(path, animation="spin")
            self.assertNotIn("\\move(", path.read_text())

    # --- End card ---

    def test_end_card_last_two_seconds_replaces_headline(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "endcard.ass"
            events = self._headline_ass(
                path, persistent=True, end_card_text="Follow for more")
            headline = [e for e in events if e[2] == "Headline"]
            card = [e for e in events if e[2] == "EndCard"]
            self.assertEqual((headline[0][0], headline[0][1]), (0.0, 18.0))
            self.assertEqual((card[0][0], card[0][1]), (18.0, 20.0))
            self.assertIn("Follow for more", card[0][3])
            # Non-persistent headline still ends before the card.
            path = Path(d) / "endcard2.ass"
            events = self._headline_ass(path, end_card_text="Follow for more")
            headline = [e for e in events if e[2] == "Headline"]
            card = [e for e in events if e[2] == "EndCard"]
            self.assertEqual((headline[0][0], headline[0][1]), (0.0, 4.0))
            self.assertEqual((card[0][0], card[0][1]), (18.0, 20.0))

    def test_end_card_without_headline(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "cardonly.ass"
            self.assertTrue(muse_worker.write_headline_ass(
                None, 20.0, path, 1080, 1920,
                end_card_text="Follow for more"))
            events = self._dialogue_events(path.read_text())
            self.assertEqual([e[2] for e in events], ["EndCard"])
            self.assertEqual((events[0][0], events[0][1]), (18.0, 20.0))

    def test_no_ost_returns_false(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "empty.ass"
            self.assertFalse(muse_worker.write_headline_ass(
                None, 20.0, path, 1080, 1920))
            self.assertFalse(muse_worker.write_headline_ass(
                "", 20.0, path, 1080, 1920))

    # --- Keyword pop-ups ---

    def _popup_segments(self):
        # tower x3, climb x2, insane/guys/view x1 — spaced so none
        # overlap after the 1s rule.
        return [self._manual_segment(0.0, 20.0, [
            (1.0, 1.5, "tower"), (2.0, 2.5, "climb"),
            (5.0, 5.5, "tower"), (6.0, 6.5, "insane"),
            (9.0, 9.5, "tower"), (12.0, 12.5, "climb"),
            (15.0, 15.5, "guys"), (16.0, 16.5, "view")])]

    def test_keyword_popups_at_spoken_timestamps(self):
        popups = muse_worker.derive_keyword_popups(
            self._popup_segments(), 0.0, 20.0)
        self.assertEqual([p["word"] for p in popups],
                         ["TOWER", "CLIMB", "INSANE", "GUYS"])
        self.assertEqual([p["start"] for p in popups],
                         [1.0, 2.0, 6.0, 15.0])
        for p in popups:
            self.assertAlmostEqual(p["end"] - p["start"], 1.0)

    def test_keyword_popups_never_overlap(self):
        # climb's first mention is 0.5s after tower's — keep tower only.
        segs = [self._manual_segment(0.0, 20.0, [
            (1.0, 1.5, "tower"), (1.5, 2.0, "climb"),
            (5.0, 5.5, "tower"), (9.0, 9.5, "tower"),
            (12.0, 12.5, "climb")])]
        popups = muse_worker.derive_keyword_popups(segs, 0.0, 20.0)
        self.assertEqual([p["word"] for p in popups], ["TOWER"])

    def test_keyword_popups_max_four(self):
        pairs = []
        for i, word in enumerate(
                ["tower", "climb", "insane", "guys", "view", "mission"]):
            pairs.append((float(i * 2), float(i * 2 + 0.5), word))
            pairs.append((float(i * 2 + 10), float(i * 2 + 10.5), word))
        segs = [self._manual_segment(0.0, 20.0, pairs)]
        self.assertLessEqual(
            len(muse_worker.derive_keyword_popups(segs, 0.0, 20.0)), 4)

    def test_keyword_popups_silent_clip(self):
        self.assertEqual(muse_worker.derive_keyword_popups([], 0.0, 20.0), [])
        self.assertEqual(
            muse_worker.derive_keyword_popups(
                [_segment(0.0, 20.0, "um uh hmm")], 0.0, 20.0), [])

    def test_keyword_popups_burned_into_ass(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "popups.ass"
            popups = muse_worker.derive_keyword_popups(
                self._popup_segments(), 0.0, 20.0)
            self.assertTrue(muse_worker.write_headline_ass(
                "WIN THE PS5 TODAY", 20.0, path, 1080, 1920,
                keyword_popups=popups))
            events = self._dialogue_events(path.read_text())
            pops = [e for e in events if e[2] == "KeywordPop"]
            self.assertEqual(len(pops), 4)
            self.assertEqual((pops[0][0], pops[0][1]), (1.0, 2.0))
            self.assertIn("TOWER", pops[0][3])
            # Pop entrance on every pop-up.
            self.assertIn("\\fscx60\\fscy60", pops[0][3])

    # --- Lower-third tag ---

    def test_lower_third_only_when_text_set(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "tag.ass"
            self.assertTrue(muse_worker.write_headline_ass(
                None, 20.0, path, 1080, 1920,
                lower_third_text="@magicianclips"))
            events = self._dialogue_events(path.read_text())
            tags = [e for e in events if e[2] == "LowerThirdTag"]
            self.assertEqual(len(tags), 1)
            self.assertEqual((tags[0][0], tags[0][1]), (0.0, 20.0))
            self.assertIn("@magicianclips", tags[0][3])
            # No text, no tag — and no headline either means False.
            path = Path(d) / "notag.ass"
            self.assertFalse(muse_worker.write_headline_ass(
                None, 20.0, path, 1080, 1920, lower_third_text=""))
            # The tag style sits above the bottom captions (MarginV 260).
            self.assertIn(",2,40,40,260,1", (Path(d) / "tag.ass").read_text())

    # --- Progress bar ---

    def test_progress_bar_source(self):
        src = muse_worker._progress_bar_source(1080, 20.0)
        self.assertIn("color=c=0x8b5cf6:s=1080x8", src)
        self.assertIn("geq=r=139:g=92:b=246", src)
        self.assertIn("a='if(lt(X,1080*T/20.000),255,0)'", src)
        self.assertTrue(src.endswith("[bar]"))
        # Other widths/durations are honoured.
        src = muse_worker._progress_bar_source(720, 30.0)
        self.assertIn("s=720x8", src)
        self.assertIn("720*T/30.000", src)

    # --- Card backgrounds (drawbox, not ASS BorderStyle 3) ---

    def test_text_box_filter_geometry(self):
        # "Follow for more" at fs 96, centred vertically on a 1920
        # frame: a filled 80%-black box, centred horizontally, with
        # the enable timeline only when asked.
        s = muse_worker._text_box_filter(
            1080, "Follow for more", 96, 960,
            enable="between(t,18.000,20.000)")
        self.assertIn("color=black@0.8:t=fill", s)
        self.assertIn("enable='between(t,18.000,20.000)'", s)
        m = re.match(
            r"drawbox=x=(\d+):y=(\d+):w=(\d+):h=(\d+):", s)
        self.assertIsNotNone(m)
        x, y, w, h = (int(v) for v in m.groups())
        # Centred within 1px (integer division on an odd box width).
        self.assertAlmostEqual(x + w / 2, 540, delta=1)
        self.assertAlmostEqual(y + h / 2, 960, delta=1)
        self.assertLess(w, 1080)
        # No enable asked: no enable clause at all.
        s2 = muse_worker._text_box_filter(1080, "@magicianclips", 40, 1636,
                                          pad_x=30, pad_y=16)
        self.assertNotIn("enable=", s2)
        self.assertIn("color=black@0.8:t=fill", s2)

    def test_end_card_and_tag_styles_use_outline_not_opaque_box(self):
        # This libass build does not render BorderStyle 3 opaque
        # boxes (verified 2026-11-25: text rendered, box did not), so
        # the card/band background is a drawbox and the ASS styles
        # carry an outline only (BorderStyle 1, Outline 2).
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "card.ass"
            self.assertTrue(muse_worker.write_headline_ass(
                None, 20.0, path, 1080, 1920,
                end_card_text="Follow for more",
                lower_third_text="@magicianclips"))
            text = path.read_text()
            self.assertIn("Style: EndCard,Noto Serif,96,", text)
            self.assertIn(",1,2,0,5,40,40,0,1", text)
            self.assertNotIn(",3,0,0,5,40,40,0,1", text)
            self.assertIn("Style: LowerThirdTag,Noto Serif,40,", text)
            self.assertIn(",1,2,0,2,40,40,260,1", text)

    # --- Job note ---

    def test_ready_note_batch7_lines(self):
        stats = {"ost_persistent": True, "end_card": True,
                 "keyword_popups": 3, "keyword_popups_on": True,
                 "lower_third": True, "progress_bar": True}
        note = muse_worker._ready_note(
            [{"signals": []}], 1, [],
            rendered=[{"_batch1_stats": stats}])
        self.assertIn("On-screen headline shown for the full clip.", note)
        self.assertIn("Follow end card shown in the last 2 seconds.", note)
        self.assertIn("3 keyword pop-up(s) shown.", note)
        self.assertIn("Lower-third tag shown for the full clip.", note)
        self.assertIn("Progress bar shown.", note)
        # Pop-ups on but silent: the honest line, not a count.
        stats = {"ost_persistent": False, "end_card": False,
                 "keyword_popups": 0, "keyword_popups_on": True,
                 "lower_third": False, "progress_bar": False}
        note = muse_worker._ready_note(
            [{"signals": []}], 1, [],
            rendered=[{"_batch1_stats": stats}])
        self.assertIn("Keyword pop-ups on, but no words to pop up", note)
        self.assertNotIn("keyword pop-up(s) shown", note)
        # Everything off: no Batch 7 lines at all.
        note = muse_worker._ready_note(
            [{"signals": []}], 1, [],
            rendered=[{"_batch1_stats": {}}])
        self.assertIsNone(note)


class Batch9StylesTests(unittest.TestCase):
    """Batch 9 (2026-11-25): two new caption styles — Comic Pop and
    Marker — plus the Neon Glow pink/cyan alternation. All our own
    work: same generic concepts as the competitor's Comic/Marker,
    but our own names, samples, colours and rendering."""

    NEW_STYLES = ["comic", "marker"]

    def _words_at(self, pairs):
        return [{"start": s, "end": e, "word": w} for s, e, w in pairs]

    def _manual_segment(self, start, end, pairs):
        words = self._words_at(pairs)
        return {"start": start, "end": end,
                "text": " ".join(w[2] for w in pairs), "words": words}

    def _ass_for(self, style, tmp):
        segments = [self._manual_segment(
            0.0, 5.0, [(0.5, 0.9, "hello"), (1.0, 1.4, "brave"),
                       (1.5, 1.9, "new"), (2.0, 2.4, "world")])]
        path = tmp / f"{style}.ass"
        self.assertTrue(muse_worker.write_clip_ass(
            segments, 0.0, 5.0, style, path, 864, 1080, 1920, "split"))
        return path.read_text()

    def test_new_styles_in_dict(self):
        for style in self.NEW_STYLES:
            self.assertIn(style, muse_worker.CAPTION_STYLES)
        # 23 + Comic Pop + Marker = 25.
        self.assertEqual(len(muse_worker.CAPTION_STYLES), 25)

    def test_new_styles_render_distinct_ass(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            texts = {s: self._ass_for(s, tmp)
                     for s in self.NEW_STYLES + ["neon", "punchy"]}
            # Each style's file differs from every other style's.
            self.assertEqual(len(set(texts.values())), 4)
            # Comic: wobble entrance (\frz) and the mint/yellow/cyan
            # accent cycle — one colour per word.
            self.assertIn("\\frz-8", texts["comic"])
            self.assertIn("\\1c&H0099D334&", texts["comic"])  # mint
            self.assertIn("\\1c&H0015CCFA&", texts["comic"])  # yellow
            self.assertIn("\\1c&H00EED322&", texts["comic"])  # cyan
            # Marker: every spoken word orange, alternating tilt.
            self.assertIn("\\1c&H003C92FB&", texts["marker"])  # orange
            self.assertIn("\\frz-3", texts["marker"])
            self.assertIn("\\frz3", texts["marker"])
            # Neon: pink / cyan alternate word to word.
            self.assertIn("\\1c&H00EED322&", texts["neon"])  # cyan
            self.assertIn("\\1c&H009948EC&", texts["neon"])  # pink

    def test_comic_style_line_italic_pink_shadow(self):
        with tempfile.TemporaryDirectory() as d:
            text = self._ass_for("comic", Path(d))
            # White on black outline, pink BackColour, italic (-1 in
            # both the Bold and Italic columns).
            self.assertIn(
                "Style: Comic,Comic Neue,110,&H00FFFFFF,&H0000FFFF,"
                "&H00000000,&H009D6BFF,-1,-1,0,0,", text)

    def test_marker_style_line_black_outline(self):
        with tempfile.TemporaryDirectory() as d:
            text = self._ass_for("marker", Path(d))
            # White on BLACK outline (width 3) + shadow 1, italic —
            # the outline is not yellow; the accent is the orange
            # spoken word, not the outline.
            self.assertIn(
                "Style: Marker,Caveat,110,&H00FFFFFF,&H0000FFFF,"
                "&H00000000,&H80000000,-1,-1,0,0,100,100,0,0,1,3,1,",
                text)


class HeadlineScorerBatch9Tests(unittest.TestCase):
    """Batch 9: headlines are complete natural phrases only — never
    a fragment that starts/ends on a stopword, never a lone function
    word, never a stopword-only stretch (the Batch 7
    "TO I HAVE TO I TO" case)."""

    def _headline(self, segments, start=10.0, end=40.0):
        return muse_worker.derive_on_screen_text(
            {"start": start, "end": end}, segments, {})

    def test_batch7_stopword_stretch_never_wins(self):
        # The exact Batch 7 failure: a stopword-only stretch spoken
        # before the real phrase must never become the headline.
        segments = [
            _segment(10.0, 20.0, "to i have to i to"),
            _segment(22.0, 32.0, "climb the tower now"),
        ]
        self.assertEqual(self._headline(segments), "CLIMB THE TOWER NOW")

    def test_all_stopword_window_gets_no_headline(self):
        segments = [_segment(10.0, 20.0, "to i have to i to")]
        self.assertIsNone(self._headline(segments))

    def test_leading_stopword_trimmed(self):
        segments = [_segment(10.0, 20.0, "we climb the tower today")]
        self.assertEqual(self._headline(segments), "CLIMB THE TOWER TODAY")

    def test_trailing_stopword_trimmed(self):
        segments = [_segment(10.0, 20.0, "climb the tower is")]
        self.assertEqual(self._headline(segments), "CLIMB THE TOWER")

    def test_headline_starts_and_ends_on_content_words(self):
        segments = [
            _segment(10.0, 20.0, "and so we go to the"),
            _segment(22.0, 32.0, "the tower view is insane guys"),
        ]
        headline = self._headline(segments)
        self.assertIsNotNone(headline)
        words = headline.split()
        stop = muse_worker._ON_SCREEN_STOPWORDS
        self.assertNotIn(words[0].lower(), stop)
        self.assertNotIn(words[-1].lower(), stop)
        self.assertTrue(any(w.lower() not in stop for w in words))


class FontMapBatch9Tests(unittest.TestCase):
    """Batch 9 FONT MAP: one distinct typeface per caption style (25)
    + headline style (3), and the burned ASS uses it."""

    def test_map_covers_all_styles(self):
        self.assertEqual(set(muse_worker.FONT_MAP),
                         set(muse_worker.CAPTION_STYLES))
        self.assertEqual(set(muse_worker.HEADLINE_FONT_MAP),
                         set(muse_worker.HEADLINE_STYLES))

    def test_map_files_exist_and_are_distinct(self):
        seen: set[str] = set()
        for style, (_fam, _b, _i, fname) in muse_worker.FONT_MAP.items():
            path = muse_worker.FONTS_DIR / fname
            self.assertTrue(path.is_file(), f"{style}: {fname} missing")
            self.assertNotIn(fname, seen, f"{style}: {fname} reused")
            seen.add(fname)
        for style, (_fam, _b, _i, fname) in muse_worker.HEADLINE_FONT_MAP.items():
            self.assertTrue(
                (muse_worker.FONTS_DIR / fname).is_file(),
                f"headline {style}: {fname} missing")

    def test_ass_uses_mapped_font_for_every_style(self):
        with tempfile.TemporaryDirectory() as d:
            segments = [_segment(0.0, 5.0, "hello brave new world")]
            for style, (family, bold, italic, _f) in muse_worker.FONT_MAP.items():
                if style == "classic":
                    continue  # SRT path, no ASS
                path = Path(d) / f"{style}.ass"
                self.assertTrue(muse_worker.write_clip_ass(
                    segments, 0.0, 5.0, style, path, None, 1080, 1920,
                    "center_crop"), style)
                line = [ln for ln in path.read_text().splitlines()
                        if ln.startswith("Style:")][0]
                parts = line.split(",")
                self.assertEqual(parts[1], family, style)
                self.assertEqual(int(parts[7]), bold, style)
                self.assertEqual(int(parts[8]), italic, style)

    def test_headline_ass_uses_mapped_font(self):
        with tempfile.TemporaryDirectory() as d:
            for style, (family, bold, italic, _f) in muse_worker.HEADLINE_FONT_MAP.items():
                path = Path(d) / f"{style}.ass"
                self.assertTrue(muse_worker.write_headline_ass(
                    "WIN THE PS5 TODAY", 30.0, path, 1080, 1920, style))
                line = [ln for ln in path.read_text().splitlines()
                        if ln.startswith("Style: Headline,")][0]
                parts = line.split(",")
                self.assertEqual(parts[1], family, style)
                self.assertEqual(int(parts[7]), bold, style)
                self.assertEqual(int(parts[8]), italic, style)

    def test_fontconfig_resolves_every_map_entry(self):
        # libass resolves ASS Fontnames through fontconfig — ask
        # fontconfig the same question (family + Bold/Italic flags)
        # and require the exact shipped file. This is what makes the
        # preview-vs-burn match real instead of assumed.
        import shutil
        if shutil.which("fc-match") is None:
            self.skipTest("fc-match not available")
        muse_worker._ensure_repo_fonts()
        entries = (list(muse_worker.FONT_MAP.items())
                   + list(muse_worker.HEADLINE_FONT_MAP.items()))
        for style, (family, bold, italic, fname) in entries:
            query = family
            if bold == -1:
                query += ":bold"
            if italic == -1:
                query += ":italic"
            proc = subprocess.run(["fc-match", "-f", "%{file}", query],
                                  capture_output=True, text=True, timeout=30)
            resolved = Path(proc.stdout.strip()).name
            self.assertEqual(resolved, fname,
                             f"{style}: fc-match {query!r} -> {resolved}")

    def test_fonts_measure_differently(self):
        # Distinct faces must actually measure differently, or the
        # "different font per style" claim is cosmetic only.
        punchy = muse_worker.FONTS_DIR / muse_worker.FONT_MAP["punchy"][3]
        clean = muse_worker.FONTS_DIR / muse_worker.FONT_MAP["clean_subs"][3]
        w_punchy = muse_worker._measure_text_width_px(
            "HELLO BRAVE NEW WORLD", 100, punchy)
        w_clean = muse_worker._measure_text_width_px(
            "HELLO BRAVE NEW WORLD", 100, clean)
        self.assertNotEqual(w_punchy, w_clean)
        self.assertGreater(w_punchy, w_clean)  # Black is wider than Regular


class OstPositionAndFitBatch9Tests(unittest.TestCase):
    """Batch 9: OST position is independent of headline style, and
    OST (headline / tag / end card) never overflows the frame."""

    def _headline_style_line(self, text):
        for line in text.splitlines():
            if line.startswith("Style: Headline,"):
                return line.split(",")
        self.fail("no Headline style line")

    def test_effective_ost_position_defaults(self):
        self.assertEqual(
            muse_worker.effective_ost_position("bold_bar", None), "top")
        self.assertEqual(
            muse_worker.effective_ost_position("lower_third", None), "bottom")
        self.assertEqual(
            muse_worker.effective_ost_position("big_centre", None), "centre")
        self.assertEqual(
            muse_worker.effective_ost_position("bold_bar", "centre"), "centre")
        self.assertEqual(
            muse_worker.effective_ost_position("lower_third", "top"), "top")
        # Invalid / unknown falls back to the style default.
        self.assertEqual(
            muse_worker.effective_ost_position("bold_bar", "side"), "top")
        self.assertEqual(
            muse_worker.effective_ost_position("unknown_style", None), "top")

    def test_position_matrix(self):
        # (style, position, align, marginV) — the style sets the look,
        # the position sets where it sits.
        cases = [
            ("bold_bar", None, "8", "120"),
            ("bold_bar", "centre", "5", "0"),
            ("bold_bar", "bottom", "2", "40"),
            ("lower_third", None, "2", "40"),
            ("lower_third", "top", "8", "120"),
            ("lower_third", "centre", "5", "0"),
            ("big_centre", None, "5", "0"),
            ("big_centre", "top", "8", "120"),
            ("big_centre", "bottom", "2", "40"),
        ]
        with tempfile.TemporaryDirectory() as d:
            for style, pos, align, mv in cases:
                path = Path(d) / f"{style}-{pos}.ass"
                self.assertTrue(muse_worker.write_headline_ass(
                    "WIN THE PS5 TODAY", 30.0, path, 1080, 1920, style,
                    position=pos))
                parts = self._headline_style_line(path.read_text())
                self.assertEqual(parts[18], align, (style, pos))
                self.assertEqual(parts[21], mv, (style, pos))

    def _fitted_headline(self, text, style="bold_bar", **kw):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "h.ass"
            self.assertTrue(muse_worker.write_headline_ass(
                text, 30.0, path, 1080, 1920, style, **kw))
            return path.read_text()

    def test_short_headline_unchanged(self):
        text = self._fitted_headline("WIN THE PS5 TODAY")
        self.assertIn("WIN THE PS5 TODAY", text)
        self.assertNotIn("{\\fs", text)
        self.assertNotIn("\\N", text)

    def test_long_headline_fits_two_balanced_lines(self):
        long_text = "THIS IS A VERY LONG HEADLINE THAT MUST NOT OVERFLOW"
        text = self._fitted_headline(long_text)
        # The event text is the only Dialogue with the Headline style.
        event = [ln for ln in text.splitlines()
                 if ",Headline,,0,0,0,," in ln][0]
        body = event.split(",,0,0,0,,", 1)[1]
        # A {\fsN} prefix may shrink it; lines split on \N.
        m = re.search(r"\{\\fs(\d+)\}", body)
        fs = int(m.group(1)) if m else 84
        raw = re.sub(r"\{[^}]*\}", "", body)
        lines = raw.split("\\N")
        self.assertLessEqual(len(lines), 2, lines)
        h_font = (muse_worker.FONTS_DIR
                  / muse_worker.HEADLINE_FONT_MAP["bold_bar"][3])
        for line in lines:
            self.assertLessEqual(
                muse_worker._measure_text_width_px(line, fs, h_font),
                1080 - 120, line)
        # Balanced: the two lines are within 25% of each other.
        if len(lines) == 2:
            w1 = muse_worker._measure_text_width_px(lines[0], fs, h_font)
            w2 = muse_worker._measure_text_width_px(lines[1], fs, h_font)
            self.assertLessEqual(abs(w1 - w2) / max(w1, w2), 0.25)

    def test_long_tag_shrinks_to_one_line(self):
        text = self._fitted_headline(
            "WIN", lower_third_text="@A_VERY_LONG_HANDLE_THAT_KEEPS_GOING")
        event = [ln for ln in text.splitlines()
                 if ",LowerThirdTag,,0,0,0,," in ln][0]
        body = event.split(",,0,0,0,,", 1)[1]
        self.assertNotIn("\\N", body)
        m = re.search(r"\{\\fs(\d+)\}", body)
        fs = int(m.group(1)) if m else 40
        raw = re.sub(r"\{[^}]*\}", "", body)
        h_font = (muse_worker.FONTS_DIR
                  / muse_worker.HEADLINE_FONT_MAP["bold_bar"][3])
        self.assertLessEqual(
            muse_worker._measure_text_width_px(raw, fs, h_font), 1080 - 120)

    def test_long_end_card_fits_two_lines(self):
        text = self._fitted_headline(
            "WIN", end_card_text="FOLLOW FOR MORE AMAZING CLIPS EVERY DAY")
        event = [ln for ln in text.splitlines()
                 if ",EndCard,,0,0,0,," in ln][0]
        body = event.split(",,0,0,0,,", 1)[1]
        m = re.search(r"\{\\fs(\d+)\}", body)
        fs = int(m.group(1)) if m else 96
        raw = re.sub(r"\{[^}]*\}", "", body)
        lines = raw.split("\\N")
        self.assertLessEqual(len(lines), 2, lines)
        h_font = (muse_worker.FONTS_DIR
                  / muse_worker.HEADLINE_FONT_MAP["bold_bar"][3])
        for line in lines:
            self.assertLessEqual(
                muse_worker._measure_text_width_px(line, fs, h_font),
                1080 - 120, line)

    def test_fit_text_block(self):
        # Short text fits at the base size, one line.
        fs, lines = muse_worker._fit_text_block("WIN TODAY", 84, 960)
        self.assertEqual(fs, 84)
        self.assertEqual(lines, ["WIN TODAY"])
        # A long headline shrinks and wraps to at most two lines.
        fs, lines = muse_worker._fit_text_block(
            "THIS IS A VERY LONG HEADLINE THAT MUST NOT OVERFLOW", 84, 960)
        self.assertLessEqual(len(lines), 2)
        self.assertLess(fs, 84)
        # A single very long word shrinks (floored, never below 24).
        fs, lines = muse_worker._fit_text_block(
            "ANTIDISESTABLISHMENTARIANISM", 110, 960, min_fs=24)
        self.assertEqual(len(lines), 1)
        self.assertGreaterEqual(fs, 24)

    def test_middle_captions_drop_for_centre_position(self):
        with tempfile.TemporaryDirectory() as d:
            segments = [_segment(0.0, 5.0, "hello brave new world")]
            # bold_bar at the centre pushes middle captions to 62%,
            # exactly like big_centre always did.
            path = Path(d) / "centre.ass"
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 0.0, 5.0, "punchy", path, None, 1080, 1920,
                "center_crop", caption_position="middle",
                headline_style="bold_bar", ost_position="centre"))
            line = [ln for ln in path.read_text().splitlines()
                    if ln.startswith("Style: Punchy,")][0]
            self.assertEqual(line.split(",")[21], str(int(1920 * 0.62)))
            # Same style at the top: middle captions stay centred.
            path = Path(d) / "top.ass"
            self.assertTrue(muse_worker.write_clip_ass(
                segments, 0.0, 5.0, "punchy", path, None, 1080, 1920,
                "center_crop", caption_position="middle",
                headline_style="bold_bar", ost_position="top"))
            line = [ln for ln in path.read_text().splitlines()
                    if ln.startswith("Style: Punchy,")][0]
            self.assertEqual(line.split(",")[21], str(1920 // 2 - 96 // 2))

    def test_headline_background_box(self):
        # big_centre has no background; bold_bar / lower_third do.
        h_font = (muse_worker.FONTS_DIR
                  / muse_worker.HEADLINE_FONT_MAP["bold_bar"][3])
        self.assertIsNone(muse_worker._headline_background_filter(
            1080, 1920, "big_centre", "centre", 110, ["WIN TODAY"],
            h_font, "between(t,0,4)"))
        box = muse_worker._headline_background_filter(
            1080, 1920, "bold_bar", "top", 84, ["WIN TODAY"],
            h_font, "between(t,0,4)")
        self.assertIn("drawbox=", box)
        self.assertIn("between(t,0,4)", box)
        band = muse_worker._headline_background_filter(
            1080, 1920, "lower_third", "bottom", 64, ["WIN TODAY"],
            h_font, "between(t,0,4)")
        self.assertIn("drawbox=x=0:y=", band)
        self.assertIn(f":w=1080:", band)


class SentenceBoundaryAndRankingV2Tests(unittest.TestCase):
    """Batch 9 items 10 + 11: clip windows end on sentence
    boundaries, and ranking v2 scores emotional peaks.

    The snap: when a duration trim cuts mid-sentence, the window end
    moves to the nearest sentence end (unit end + 0.5s tail) if one
    is within 0.6s — the exact-mode validation tolerance, so the
    snapped window still validates in minimum/maximum modes —
    but only when the duration mode allows it. Exact mode
    NEVER snaps (Job #8: a 20.595s window failed validation
    at the 0.6s boundary and the clip was skipped, so exact
    promises exactly the target); minimum/maximum only snap
    inside their promised range. A refused snap is reported
    honestly in the reason, never as "no boundary nearby"."""

    def test_weights_sum_to_one(self):
        total = (muse_worker.W_DENSITY + muse_worker.W_COVERAGE
                 + muse_worker.W_COMPLETENESS + muse_worker.W_SILENCE
                 + muse_worker.W_ENERGY + muse_worker.W_GAMEPLAY
                 + muse_worker.W_STABILITY + muse_worker.W_HOOK
                 + muse_worker.W_PEAKS)
        self.assertAlmostEqual(total, 1.0, places=9)

    def test_snap_end_to_sentence_nearby(self):
        units = [{"end": 10.0}, {"end": 20.0}]
        # 20.4 is 0.1s from the 20.5 sentence end -> snaps to it.
        end, moved = muse_worker._snap_end_to_sentence(units, 20.4, 0.0, 0.5)
        self.assertEqual(end, 20.5)
        self.assertTrue(moved)
        # 19.0 is >0.6s from every sentence end -> unmoved.
        end, moved = muse_worker._snap_end_to_sentence(units, 19.0, 0.0, 0.5)
        self.assertEqual(end, 19.0)
        self.assertFalse(moved)
        # Already on a sentence end -> unmoved (not a snap).
        end, moved = muse_worker._snap_end_to_sentence(
            [{"end": 10.0}], 10.5, 0.0, 0.5)
        self.assertEqual(end, 10.5)
        self.assertFalse(moved)

    def test_exact_window_never_snaps(self):
        # Two sentences; the second ends at 20.0, so its end + tail
        # (20.5) is 0.5s past the 20s trim point — a boundary IS
        # nearby, but exact mode must still land on exactly 20.0
        # (Job #8: a 20.595s window failed validation at the 0.6s
        # boundary and the clip was skipped). The reason says the
        # trim is the exact target, never "no boundary nearby".
        segments = [_segment(0.0, 9.7, "First sentence here."),
                    _segment(10.0, 20.0, "Second sentence here.")]
        clips = muse_worker.select_highlights(
            segments, 30.0, _settings(clip_count=1, duration_seconds=20),
            [0.05] * 30, [])
        self.assertEqual(len(clips), 1)
        self.assertAlmostEqual(clips[0]["end"], 20.0, places=1)
        self.assertEqual(clips[0]["duration"], 20.0)
        self.assertNotIn("sentence_boundary_cut", clips[0]["signals"])
        self.assertIn("trimmed to the exact 20s target", clips[0]["reason"])
        self.assertEqual(
            clips[0]["score_breakdown"]["Completeness"], 40)

    def test_maximum_window_snaps_to_sentence_end(self):
        # Maximum mode (Max 20s): the natural span overshoots to
        # 30.5s, so the window trims to 20.0 — and the second
        # sentence ends at 19.9, 0.1s away, so it snaps to 19.9
        # instead of cutting mid-sentence at 20.0. The snap stays
        # inside the promised Max, so it is allowed here.
        segments = [_segment(0.0, 9.7, "First sentence here."),
                    _segment(10.0, 19.4, "Second sentence here."),
                    _segment(19.7, 30.0, "Third sentence here.")]
        clips = muse_worker.select_highlights(
            segments, 40.0,
            _settings(clip_count=1, duration_mode="maximum",
                      duration_seconds=20),
            [0.05] * 40, [])
        self.assertEqual(len(clips), 1)
        self.assertAlmostEqual(clips[0]["end"], 19.9, places=1)
        self.assertAlmostEqual(clips[0]["duration"], 19.9, places=1)
        self.assertIn("sentence_boundary_cut", clips[0]["signals"])
        self.assertIn("ends on a sentence boundary", clips[0]["reason"])
        self.assertEqual(
            clips[0]["score_breakdown"]["Completeness"], 100)

    def test_min_max_window_ends_on_sentence_boundary(self):
        # Min/Max (10–25s, midpoint 17s): the natural span stops at
        # 19.9s (two whole sentences) — inside the range, ending on
        # a sentence boundary, so no trim and no snap is needed.
        segments = [_segment(0.0, 9.7, "First sentence here."),
                    _segment(10.0, 19.4, "Second sentence here."),
                    _segment(19.7, 30.0, "Third sentence here.")]
        clips = muse_worker.select_highlights(
            segments, 40.0,
            _settings(clip_count=1, duration_mode="min_max",
                      duration_seconds=17, duration_min_seconds=10,
                      duration_max_seconds=25),
            [0.05] * 40, [])
        self.assertEqual(len(clips), 1)
        self.assertAlmostEqual(clips[0]["end"], 19.9, places=1)
        self.assertAlmostEqual(clips[0]["duration"], 19.9, places=1)
        self.assertIn("sentence complete", clips[0]["reason"])

    def test_min_max_window_trims_to_ceiling(self):
        # Min/Max (10–15s, midpoint 12s): the natural span runs to
        # 19.9s, past the 15s ceiling, so it trims to exactly 15.0s.
        # No sentence end sits within 0.6s of 15.0, so the cut stays
        # mid-sentence — and the note says so honestly.
        segments = [_segment(0.0, 9.7, "First sentence here."),
                    _segment(10.0, 19.4, "Second sentence here."),
                    _segment(19.7, 30.0, "Third sentence here.")]
        clips = muse_worker.select_highlights(
            segments, 40.0,
            _settings(clip_count=1, duration_mode="min_max",
                      duration_seconds=12, duration_min_seconds=10,
                      duration_max_seconds=15),
            [0.05] * 40, [])
        self.assertEqual(len(clips), 1)
        self.assertAlmostEqual(clips[0]["end"], 15.0, places=1)
        self.assertAlmostEqual(clips[0]["duration"], 15.0, places=1)
        self.assertNotIn("sentence_boundary_cut", clips[0]["signals"])

    def test_exact_window_without_nearby_boundary_stays_trimmed(self):
        # The trim point (20.0) is >0.6s from every sentence end, so
        # the old mid-sentence cut stays — and the note says so.
        segments = [_segment(0.0, 10.0, "First sentence here."),
                    _segment(10.5, 25.0, "Second sentence here.")]
        clips = muse_worker.select_highlights(
            segments, 30.0, _settings(clip_count=1, duration_seconds=20),
            [0.05] * 30, [])
        self.assertEqual(len(clips), 1)
        self.assertAlmostEqual(clips[0]["end"], 20.0, places=1)
        self.assertNotIn("sentence_boundary_cut", clips[0]["signals"])
        self.assertIn(
            "trimmed mid-sentence (no sentence boundary within 0.6s)",
            clips[0]["reason"])
        self.assertEqual(
            clips[0]["score_breakdown"]["Completeness"], 40)

    def test_peaks_reward_a_peaky_window(self):
        # Two 4-word sentences, same density, same hook, both
        # sentence-complete; only the first has loud seconds. It
        # must score higher on the Peaks signal alone.
        segments = [_segment(0.0, 19.7, "Peak moment here now."),
                    _segment(40.0, 59.5, "Quiet moment here now.")]
        energy = [0.05] * 80
        for i in (5, 6, 7):
            energy[i] = 0.9
        clips = muse_worker.select_highlights(
            segments, 80.0, _settings(clip_count=2, duration_seconds=20),
            energy, [])
        self.assertEqual(len(clips), 2)
        peaky, quiet = clips[0], clips[1]
        self.assertGreater(peaky["score"], quiet["score"])
        self.assertEqual(peaky["score_breakdown"]["Peaks"], 100)
        self.assertEqual(quiet["score_breakdown"]["Peaks"], 0)
        self.assertIn("emotional_peaks", peaky["signals"])
        self.assertNotIn("emotional_peaks", quiet["signals"])
        # Both windows are trimmed identically in exact mode (the
        # 20.2s / 20.5s natural spans are cut to exactly 20.0s —
        # exact never snaps, Job #8), so completeness is equal (40)
        # and the win is the peaks term, not completeness.
        self.assertEqual(peaky["score_breakdown"]["Completeness"], 40)
        self.assertEqual(quiet["score_breakdown"]["Completeness"], 40)


class ColourGradeBatch9Tests(unittest.TestCase):
    """Batch 9 item 12: per-job colour grade presets — none (default),
    vibrant, warm, cool, cinematic. The grade is a video filter on
    the final render only, before the captions burn; none adds no
    filter at all."""

    def test_grade_filter_lookup(self):
        self.assertEqual(muse_worker.colour_grade_filter("none"), "")
        self.assertEqual(muse_worker.colour_grade_filter("bogus"), "")
        self.assertEqual(muse_worker.colour_grade_filter(""), "")
        for grade in ("vibrant", "warm", "cool", "cinematic"):
            filt = muse_worker.colour_grade_filter(grade)
            self.assertTrue(filt)
            self.assertIn("=", filt)
        # Case-insensitive, like the render path.
        self.assertEqual(muse_worker.colour_grade_filter("Vibrant"),
                         muse_worker.colour_grade_filter("vibrant"))

    def _make_colour_source(self, path, color="0x804040"):
        """A 5s muted-colour MP4 via lavfi (no audio)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi",
               "-i", f"color=c={color}:s=640x360:d=5:r=30",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def _mean_rgb(self, video_path, png_path):
        from PIL import Image, ImageStat
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-i", str(video_path), "-frames:v", "1",
               "-f", "image2", str(png_path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        img = Image.open(png_path).convert("RGB")
        return ImageStat.Stat(img).mean

    def test_vibrant_grade_changes_the_frame(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            self._make_colour_source(src)
            info = muse_worker.probe_summary(src)
            out_plain = tmp / "plain.mp4"
            clip_plain = {"start": 0.0, "end": 5.0}
            muse_worker.render_clip(
                src, clip_plain,
                _settings(layout="center_crop", captions_enabled=False,
                          duration_mode="exact", duration_seconds=5),
                [], out_plain, info, tmp)
            self.assertEqual(
                clip_plain["_batch1_stats"]["colour_grade"], "none")
            out_graded = tmp / "graded.mp4"
            clip_graded = {"start": 0.0, "end": 5.0}
            muse_worker.render_clip(
                src, clip_graded,
                _settings(layout="center_crop", captions_enabled=False,
                          duration_mode="exact", duration_seconds=5,
                          colour_grade="vibrant"),
                [], out_graded, info, tmp)
            self.assertEqual(
                clip_graded["_batch1_stats"]["colour_grade"], "vibrant")
            for out in (out_plain, out_graded):
                rendered = muse_worker.probe_summary(out)
                self.assertEqual((rendered["width"], rendered["height"]),
                                 (1080, 1920))
                self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.6)
            # The grade must measurably change the pixels: the muted
            # dark red gets more saturated / higher contrast.
            plain = self._mean_rgb(out_plain, tmp / "plain.png")
            graded = self._mean_rgb(out_graded, tmp / "graded.png")
            shift = sum(abs(a - b) for a, b in zip(plain, graded))
            self.assertGreater(shift, 3.0,
                               f"plain {plain} vs graded {graded}")


class MusicBedAndSfxBatch9Tests(unittest.TestCase):
    """Batch 9 item 13: per-job music bed (ducked under speech with
    sidechain compression) + SFX (whoosh on zoom punch-ins, pop on
    keyword pop-ups) from the repo's own synthesised sounds."""

    def test_sfx_events_for_clip(self):
        # whoosh at the clip start + each punch-in; pop at each pop-up.
        events = muse_worker.sfx_events_for_clip(
            "whoosh_pop", [(1.0, 2.0), (3.0, 4.0)],
            [{"word": "TOWER", "start": 0.5},
             {"word": "CLIMB", "start": 2.5}], 5.0)
        self.assertEqual(events, [("whoosh", 0.0), ("pop", 0.5),
                                  ("whoosh", 1.0), ("pop", 2.5),
                                  ("whoosh", 3.0)])
        # A punch-in at the clip start is ONE whoosh, not two.
        events = muse_worker.sfx_events_for_clip(
            "whoosh", [(0.1, 1.0)], [], 5.0)
        self.assertEqual(events, [("whoosh", 0.0)])
        # Capped at 8, earliest first.
        popups = [{"word": f"W{i}", "start": float(i)} for i in range(10)]
        events = muse_worker.sfx_events_for_clip("pop", [], popups, 20.0)
        self.assertEqual(len(events), 8)
        self.assertEqual(events[-1], ("pop", 7.0))
        # none / unknown -> no events.
        self.assertEqual(muse_worker.sfx_events_for_clip("none", [(1.0, 2.0)],
                                                          [{"start": 1.0}], 5.0), [])
        self.assertEqual(muse_worker.sfx_events_for_clip("bogus", [(1.0, 2.0)],
                                                          [{"start": 1.0}], 5.0), [])

    def test_download_music_bed_no_url(self):
        class _Api:
            def download_brand_asset(self, url, dest):
                raise AssertionError("must not download without a URL")
        path, name, note = muse_worker._download_music_bed(
            _Api(), {"id": 1}, Path("/tmp"))
        self.assertIsNone(path)
        self.assertIsNone(name)
        self.assertIsNone(note)

    def test_download_music_bed_failure_never_raises(self):
        class _Api:
            def download_brand_asset(self, url, dest):
                raise RuntimeError("HTTP 404")
        path, name, note = muse_worker._download_music_bed(
            _Api(), {"id": 1, "music_bed_url": "http://x/bed",
                     "music_bed_name": "bed.mp3"}, Path("/tmp"))
        self.assertIsNone(path)
        self.assertEqual(name, "bed.mp3")
        self.assertIn("download failed", note)

    def test_download_music_bed_accepts_audio_only_mp3(self):
        # REGRESSION (Batch 9, 2026-11-25 — proof Job #67): a music bed
        # is AUDIO-ONLY, so it must not be probed with probe_summary,
        # which requires a video stream. The old code raised "No video
        # stream found" for a perfectly good MP3 and the bed was
        # silently dropped with a wrong "has no audio stream" note.
        import shutil
        import tempfile
        bed = Path(tempfile.gettempdir()) / "batch9-bed-test.mp3"
        subprocess.run([muse_worker.FFMPEG, "-y", "-v", "error",
                        "-f", "lavfi", "-i", "sine=frequency=330:duration=2",
                        "-ac", "1", "-ar", "44100", str(bed)],
                       check=True, timeout=60)

        class _Api:
            def download_brand_asset(self, url, dest):
                shutil.copy(bed, dest)
                return dest

        with tempfile.TemporaryDirectory() as job_dir:
            path, name, note = muse_worker._download_music_bed(
                _Api(), {"id": 67, "music_bed_url": "http://x/bed",
                         "music_bed_name": "test-bed.mp3"}, Path(job_dir))
            self.assertIsNotNone(path)
            self.assertTrue(path.exists())
            self.assertEqual(name, "test-bed.mp3")
            self.assertIsNone(note)

    def test_download_music_bed_rejects_file_with_no_audio_stream(self):
        # A downloaded file with no audio stream (e.g. a PNG saved as
        # .mp3) is still refused — the fix accepts audio-only files,
        # not audio-less ones.
        import shutil
        import tempfile
        png = Path(tempfile.gettempdir()) / "batch9-bed-test.png"
        subprocess.run([muse_worker.FFMPEG, "-y", "-v", "error",
                        "-f", "lavfi", "-i", "color=c=0x204060:s=64x64:d=1",
                        "-frames:v", "1", str(png)],
                       check=True, timeout=60)

        class _Api:
            def download_brand_asset(self, url, dest):
                shutil.copy(png, dest)
                return dest

        with tempfile.TemporaryDirectory() as job_dir:
            path, name, note = muse_worker._download_music_bed(
                _Api(), {"id": 67, "music_bed_url": "http://x/bed",
                         "music_bed_name": "not-audio.mp3"}, Path(job_dir))
            self.assertIsNone(path)
            self.assertEqual(name, "not-audio.mp3")
            self.assertIn("no audio stream", note)

    def _make_source_with_gap(self, path):
        """5s colour video; audio is a 440Hz sine muted 3-5s (so the
        music bed, if mixed in, is the only sound there)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i", "color=c=0x804040:s=640x360:d=5:r=30",
               "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
               "-filter_complex",
               "[1:a]volume=0:enable='between(t,3,5)'[aout]",
               "-map", "0:v", "-map", "[aout]",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def _make_bed(self, path):
        """10s 220Hz sine as MP3 (44.1kHz — exercises the bed's
        resample to 48k stereo in the mix)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i", "sine=frequency=220:duration=10",
               "-c:a", "libmp3lame", "-b:a", "128k", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def _mean_volume_db(self, video_path, start, duration):
        cmd = [muse_worker.FFMPEG, "-v", "info",
               "-ss", str(start), "-t", str(duration),
               "-i", str(video_path), "-af", "volumedetect",
               "-f", "null", "-"]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        m = re.search(r"mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB", proc.stderr)
        self.assertIsNotNone(m, proc.stderr[-500:])
        return float(m.group(1))

    def test_render_with_bed_and_sfx(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            self._make_source_with_gap(src)
            bed = tmp / "bed-test.mp3"
            self._make_bed(bed)
            info = muse_worker.probe_summary(src)
            self.assertTrue(info["has_audio"])
            segments = [_segment(0.0, 5.0, "tower tower tower climb climb climb")]
            clip = {"start": 0.0, "end": 5.0,
                    "_zoom_moments": [(1.0, 2.0)]}
            out = tmp / "out.mp4"
            muse_worker.render_clip(
                src, clip,
                _settings(layout="center_crop", captions_enabled=False,
                          duration_mode="exact", duration_seconds=5,
                          silence_removal=False, filler_removal=False,
                          sfx="whoosh_pop", keyword_popups=True),
                segments, out, info, tmp, music_bed_path=bed)
            rendered = muse_worker.probe_summary(out)
            self.assertEqual((rendered["width"], rendered["height"]),
                             (1080, 1920))
            self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.6)
            self.assertTrue(rendered["has_audio"])
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["music_bed"], "bed-test.mp3")
            self.assertIsNone(stats["music_bed_skipped"])
            # whoosh at 0.0 + the 1.0s punch-in; pop at the two
            # keyword pop-ups (tower 0.0, climb 2.5).
            self.assertEqual(stats["sfx_counts"], {"whoosh": 2, "pop": 2})
            # The bed is audible where the source is silent (3-5s):
            # without the bed that stretch would be digital silence.
            self.assertGreater(self._mean_volume_db(out, 3.5, 1.0), -60.0)
            # And the speech stretch is louder than the bed-only one
            # (the bed ducks under the speech, it does not replace it).
            self.assertGreater(self._mean_volume_db(out, 0.5, 1.0),
                               self._mean_volume_db(out, 3.5, 1.0))

    def test_render_without_bed_or_sfx_uses_old_audio_path(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            self._make_source_with_gap(src)
            info = muse_worker.probe_summary(src)
            clip = {"start": 0.0, "end": 5.0}
            out = tmp / "out.mp4"
            muse_worker.render_clip(
                src, clip,
                _settings(layout="center_crop", captions_enabled=False,
                          duration_mode="exact", duration_seconds=5,
                          silence_removal=False, filler_removal=False),
                [], out, info, tmp)
            rendered = muse_worker.probe_summary(out)
            self.assertTrue(rendered["has_audio"])
            self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.6)
            stats = clip["_batch1_stats"]
            self.assertIsNone(stats["music_bed"])
            self.assertEqual(stats["sfx_counts"], {"whoosh": 0, "pop": 0})
            # The source-silent stretch stays silent: no bed was mixed.
            self.assertLess(self._mean_volume_db(out, 3.5, 1.0), -80.0)

    def test_sfx_whoosh_audible_on_silent_source(self):
        # No source audio at all: the whoosh is the only sound, so
        # its audibility is directly measurable.
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi", "-i", "color=c=0x804040:s=640x360:d=5:r=30",
                   "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                   "-pix_fmt", "yuv420p", str(src)]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            info = muse_worker.probe_summary(src)
            self.assertFalse(info["has_audio"])
            clip = {"start": 0.0, "end": 5.0,
                    "_zoom_moments": [(1.0, 2.0)]}
            out = tmp / "out.mp4"
            muse_worker.render_clip(
                src, clip,
                _settings(layout="center_crop", captions_enabled=False,
                          duration_mode="exact", duration_seconds=5,
                          silence_removal=False, filler_removal=False,
                          sfx="whoosh"),
                [], out, info, tmp)
            rendered = muse_worker.probe_summary(out)
            self.assertTrue(rendered["has_audio"])
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["sfx_counts"], {"whoosh": 2, "pop": 0})
            # The whoosh (0-0.8s and 1.0-1.8s) is audible; the tail
            # of the clip (4-5s) is silent.
            self.assertGreater(self._mean_volume_db(out, 0.1, 0.6), -50.0)
            self.assertLess(self._mean_volume_db(out, 4.0, 0.9), -80.0)


class VariantRerenderBatch9Tests(unittest.TestCase):
    """Batch 9 item 14c: a variant re-render uploads a NEW clip row
    (Variant B) with its own headline style; a plain re-render
    replaces the file in place and keeps the job's headline."""

    def _run(self, rerender):
        class FakeApi:
            def __init__(self):
                self.statuses = []
                self.replacements = []
                self.variants = []
                self.render_settings = None

            def set_rerender_status(self, rerender_id, status,
                                    error_message=None):
                self.statuses.append((rerender_id, status))

            def get_job(self, job_id):
                return {"id": job_id,
                        "settings": {"caption_style": "punchy",
                                     "headline_style": "bold_bar",
                                     "captions_language": "auto"},
                        "brand_assets": None,
                        "music_bed_url": None}

            def upload_replacement_clip(self, clip_id, clip_path, rerender_id,
                                        thumbnail=None, duration_seconds=None,
                                        candidates=None):
                self.replacements.append((clip_id, rerender_id))

            def upload_variant_clip(self, clip_id, clip_path, rerender_id,
                                    thumbnail=None, duration_seconds=None,
                                    candidates=None, face_tracked=False):
                self.variants.append((clip_id, rerender_id, face_tracked))

        api = FakeApi()

        def fake_render_clip(source, clip, settings, segs, out_path,
                             source_info, job_dir, music_bed_path=None):
            api.render_settings = dict(settings)
            clip["_batch1_stats"] = {"face_tracked": True}
            Path(out_path).write_bytes(b"fake mp4")

        with mock.patch.object(muse_worker, "acquire_source",
                               return_value=(Path("/tmp/fake-source.mp4"),
                                             "stubbed")), \
            mock.patch.object(muse_worker, "probe_summary",
                              return_value={"duration": 200.0, "width": 640,
                                            "height": 360, "video_codec": "h264",
                                            "has_audio": True}), \
            mock.patch.object(muse_worker, "extract_audio"), \
            mock.patch.object(muse_worker, "transcribe", return_value=[]), \
            mock.patch.object(muse_worker, "wav_rms_profile", return_value=[]), \
            mock.patch.object(muse_worker, "render_clip",
                              side_effect=fake_render_clip), \
            mock.patch.object(muse_worker, "validate_clip",
                              return_value={"duration": 20.0, "width": 1080,
                                            "height": 1920, "size_bytes": 1234}), \
            mock.patch.object(muse_worker, "extract_thumbnail",
                              return_value=None), \
            mock.patch.object(muse_worker, "extract_thumbnail_candidates",
                              return_value=[]):
            muse_worker.process_rerender(api, rerender)
        return api

    def test_variant_rerender_uploads_a_new_clip(self):
        rerender = {"id": 7, "clip_id": 100, "job_id": 65,
                    "caption_style": "slam", "is_variant": True,
                    "variant_headline_style": "big_centre",
                    "start_seconds": 10.0, "end_seconds": 30.0,
                    "duration_seconds": 20.0}
        api = self._run(rerender)
        self.assertEqual(len(api.variants), 1)
        self.assertEqual(api.variants[0], (100, 7, True))
        self.assertEqual(api.replacements, [])
        # The render used the variant's own styles.
        self.assertEqual(api.render_settings["caption_style"], "slam")
        self.assertEqual(api.render_settings["headline_style"], "big_centre")

    def test_plain_rerender_replaces_in_place(self):
        rerender = {"id": 8, "clip_id": 100, "job_id": 65,
                    "caption_style": "neon", "is_variant": False,
                    "variant_headline_style": None,
                    "start_seconds": 10.0, "end_seconds": 30.0,
                    "duration_seconds": 20.0}
        api = self._run(rerender)
        self.assertEqual(len(api.replacements), 1)
        self.assertEqual(api.replacements[0], (100, 8))
        self.assertEqual(api.variants, [])
        # The job's headline style is kept for a plain re-render.
        self.assertEqual(api.render_settings["caption_style"], "neon")
        self.assertEqual(api.render_settings["headline_style"], "bold_bar")


@unittest.skipIf(_cv2_for_tests is None, "cv2 only in the worker venv")
class BestFrameThumbnailBatch9Tests(unittest.TestCase):
    """Batch 9 item 14d: the main thumbnail is the best frame
    (sharpest + brightest + face-present), not a fixed time."""

    def _write_frame(self, path, array):
        self.assertTrue(_cv2_for_tests.imwrite(str(path), array))

    def test_sharp_beats_blurred(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            idx = _np_for_tests.indices((200, 200)).sum(axis=0) % 2
            checker = (idx * 255).astype("uint8")
            blurred = _cv2_for_tests.GaussianBlur(checker, (9, 9), 0)
            sharp_path = tmp / "sharp.jpg"
            blur_path = tmp / "blur.jpg"
            self._write_frame(sharp_path, checker)
            self._write_frame(blur_path, blurred)
            sharp = muse_worker.score_thumbnail_frame(sharp_path)
            blur = muse_worker.score_thumbnail_frame(blur_path)
            self.assertIsNotNone(sharp)
            self.assertIsNotNone(blur)
            self.assertGreater(sharp["sharpness"], blur["sharpness"] * 2)

    def test_brightness_prefers_well_exposed(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            scores = {}
            for name, value in (("dark", 30), ("ideal", 150), ("blown", 250)):
                path = tmp / f"{name}.jpg"
                self._write_frame(
                    path, _np_for_tests.full((100, 100), value, dtype="uint8"))
                scores[name] = muse_worker.score_thumbnail_frame(path)
            self.assertGreater(scores["ideal"]["brightness"],
                               scores["blown"]["brightness"])
            self.assertGreater(scores["blown"]["brightness"],
                               scores["dark"]["brightness"])
            self.assertAlmostEqual(scores["ideal"]["brightness"], 1.0, places=1)

    def test_face_term_with_mocked_cascade(self):
        class FakeCascade:
            def __init__(self, faces):
                self._faces = faces

            def detectMultiScale(self, gray, *args, **kwargs):
                return self._faces

        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            path = tmp / "frame.jpg"
            self._write_frame(
                path, _np_for_tests.full((200, 200), 150, dtype="uint8"))
            with_face = muse_worker.score_thumbnail_frame(
                path, cascade=FakeCascade([(10, 10, 50, 50)]))
            without_face = muse_worker.score_thumbnail_frame(
                path, cascade=FakeCascade([]))
            self.assertEqual(with_face["face"], 1)
            self.assertEqual(without_face["face"], 0)

    def _make_testsrc(self, path, duration=5):
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi",
               "-i", f"testsrc=duration={duration}:size=640x360:rate=30",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_pick_best_frame_on_testsrc(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            self._make_testsrc(clip, duration=5)
            best, scores = muse_worker.pick_best_thumbnail_frame(
                clip, tmp, "best", 5.0)
            self.assertIsNotNone(best)
            self.assertTrue(best.exists())
            self.assertGreater(best.stat().st_size, 0)
            self.assertIsNotNone(scores)
            self.assertGreaterEqual(scores["score"], 0.0)
            self.assertLessEqual(scores["score"], 1.0)
            self.assertGreaterEqual(scores["sharpness"], 0.0)
            self.assertGreaterEqual(scores["brightness"], 0.0)
            self.assertLessEqual(scores["brightness"], 1.0)
            self.assertIn(scores["face"], (0, 1))
            self.assertGreaterEqual(scores["at_seconds"], 0.0)
            self.assertLessEqual(scores["at_seconds"], 5.0)

    def test_pick_skips_intro_and_tail(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            self._make_testsrc(clip, duration=10)
            _best, scores = muse_worker.pick_best_thumbnail_frame(
                clip, tmp, "skip", 10.0, skip_seconds=8.0)
            self.assertIsNotNone(scores)
            self.assertGreaterEqual(scores["at_seconds"], 8.0)
            _best, scores = muse_worker.pick_best_thumbnail_frame(
                clip, tmp, "tail", 10.0, skip_tail_seconds=8.0)
            self.assertIsNotNone(scores)
            self.assertLessEqual(scores["at_seconds"], 2.0)

    def test_pick_returns_none_for_bad_input(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            self._make_testsrc(clip, duration=5)
            self.assertEqual(
                muse_worker.pick_best_thumbnail_frame(clip, tmp, "x", 0.0),
                (None, None))
            self.assertEqual(
                muse_worker.pick_best_thumbnail_frame(
                    tmp / "missing.mp4", tmp, "y", 5.0),
                (None, None))


class OstLanguageBatch9Tests(unittest.TestCase):
    """Batch 9: the broad translation list + ost_language headline translation."""

    def test_translation_targets_cover_the_broad_list(self):
        # The 32 languages the user asked for (ISO 639-1; zh-CN for
        # Simplified Chinese) — the same list the backend states in
        # JobSettingsRules::translationLanguages().
        for code in ("es", "fr", "de", "pt", "ar", "tr", "id", "bn", "pa",
                     "ta", "te", "ml", "mr", "gu", "ru", "ja", "ko",
                     "zh-CN", "it", "nl", "pl", "uk", "vi", "th", "fa",
                     "ps", "sd", "ne", "si"):
            self.assertIn(code, muse_worker.TRANSLATION_TARGETS)
        self.assertEqual(len(muse_worker.TRANSLATION_TARGETS), 32)

    def test_translate_headline_source_means_no_call(self):
        with mock.patch.object(
                muse_worker, "_mymemory_translate",
                side_effect=AssertionError("must not call")):
            text, status = muse_worker._translate_headline(
                "THIS IS HUGE", {"ost_language": "source"})
        self.assertEqual((text, status), ("THIS IS HUGE", "none"))

    def test_translate_headline_unknown_target_means_no_call(self):
        with mock.patch.object(
                muse_worker, "_mymemory_translate",
                side_effect=AssertionError("must not call")):
            text, status = muse_worker._translate_headline(
                "THIS IS HUGE", {"ost_language": "xx"})
        self.assertEqual((text, status), ("THIS IS HUGE", "none"))

    def test_translate_headline_uses_transcript_language_as_source(self):
        calls: list[tuple[str, str, str]] = []

        def fake(text, source, target):
            calls.append((text, source, target))
            return "esto es enorme"

        with mock.patch.object(muse_worker, "_mymemory_translate",
                               side_effect=fake):
            text, status = muse_worker._translate_headline(
                "THIS IS HUGE",
                {"ost_language": "es", "captions_language": "english"})
        self.assertEqual(calls, [("THIS IS HUGE", "en", "es")])
        # The translated headline is uppercased, like every derived
        # headline, so the burned look stays the same.
        self.assertEqual((text, status), ("ESTO ES ENORME", "ok"))

    def test_translate_headline_source_is_the_caption_target_when_translated(self):
        # Captions already translated to Spanish: the headline derives
        # from the Spanish transcript, so the source is es, not en.
        calls: list[tuple[str, str, str]] = []

        def fake(text, source, target):
            calls.append((text, source, target))
            return "c'est énorme"

        with mock.patch.object(muse_worker, "_mymemory_translate",
                               side_effect=fake):
            text, status = muse_worker._translate_headline(
                "ESTO ES ENORME",
                {"ost_language": "fr", "caption_translation": "es",
                 "captions_language": "english"})
        self.assertEqual(calls, [("ESTO ES ENORME", "es", "fr")])
        self.assertEqual((text, status), ("C'EST ÉNORME", "ok"))

    def test_translate_headline_same_language_skips_the_call(self):
        with mock.patch.object(
                muse_worker, "_mymemory_translate",
                side_effect=AssertionError("must not call")):
            text, status = muse_worker._translate_headline(
                "ESTO ES ENORME",
                {"ost_language": "es", "caption_translation": "es"})
        self.assertEqual((text, status), ("ESTO ES ENORME", "same"))

    def test_translate_headline_failure_keeps_the_original(self):
        calls: list[str] = []

        def fake(text, source, target):
            calls.append(text)
            return None

        with mock.patch.object(muse_worker, "_mymemory_translate",
                               side_effect=fake):
            text, status = muse_worker._translate_headline(
                "THIS IS HUGE",
                {"ost_language": "es", "captions_language": "english"})
        # One attempt + one retry, then the original headline stands.
        self.assertEqual(len(calls), 2)
        self.assertEqual((text, status), ("THIS IS HUGE", "failed"))

    def test_translate_segments_accepts_the_new_targets(self):
        # The broad list flows through the caption path too (mocked).
        segments = [_segment(0.0, 5.0, "hello world")]
        with mock.patch.object(muse_worker, "_mymemory_translate",
                               return_value="hola mundo"):
            out, info = muse_worker.translate_segments(
                segments, "es", source_language="english")
        self.assertEqual(info["status"], "ok")
        self.assertEqual(out[0]["text"], "hola mundo")


class CampaignBatch12Tests(unittest.TestCase):
    """Batch 12 (2026-11-25): campaign requirements — structured
    Required/Optional fields, required items applied verbatim, the
    OST hint steering the headline scorer, and per-clip title +
    hashtag derivation from each clip's own spoken words."""

    def _clip(self):
        return {"start": 10.0, "end": 32.0}

    def _segs(self):
        return [
            _segment(10.0, 20.0, "we climb to the highest point of the tower"),
            _segment(22.0, 32.0, "why is this view insane guys tell me"),
        ]

    # --- Required OST -------------------------------------------------

    def test_required_ost_verbatim_wins_over_brief_and_transcript(self):
        settings = {
            "campaign_ost": "NEW LAPTOP DROP",
            "campaign_ost_required": True,
            "campaign_requirements": "On-screen text: FROM THE BRIEF",
            "notes": "",
        }
        self.assertEqual(
            muse_worker.derive_on_screen_text(self._clip(), self._segs(), settings),
            "NEW LAPTOP DROP")

    def test_required_ost_capped_at_60_chars(self):
        settings = {"campaign_ost": "X" * 80, "campaign_ost_required": True}
        headline = muse_worker.derive_on_screen_text(
            self._clip(), self._segs(), settings)
        self.assertIsNotNone(headline)
        self.assertLessEqual(len(headline), 60)

    def test_optional_ost_is_not_binding(self):
        # Optional OST text is a hint, not a burn-in: the transcript
        # headline wins (the brief carries no explicit line here).
        settings = {"campaign_ost": "NEW LAPTOP DROP",
                    "campaign_ost_required": False,
                    "campaign_requirements": "", "notes": ""}
        headline = muse_worker.derive_on_screen_text(
            self._clip(), self._segs(), settings)
        self.assertNotEqual(headline, "NEW LAPTOP DROP")
        self.assertEqual(headline, "CLIMB TO THE HIGHEST POINT")

    def test_required_ost_helper_returns_none_when_optional(self):
        self.assertIsNone(muse_worker._required_campaign_ost(
            {"campaign_ost": "TEXT", "campaign_ost_required": False}))
        self.assertIsNone(muse_worker._required_campaign_ost({}))
        self.assertEqual(muse_worker._required_campaign_ost(
            {"campaign_ost": "TEXT", "campaign_ost_required": True}), "TEXT")

    # --- OST hint ------------------------------------------------------

    def test_hint_type_classification(self):
        self.assertEqual(muse_worker._hint_type("question style"), "question")
        self.assertEqual(muse_worker._hint_type("Make it a question?"), "question")
        self.assertEqual(muse_worker._hint_type("statement"), "statement")
        self.assertEqual(muse_worker._hint_type("shout it!"), "exclamation")
        self.assertIsNone(muse_worker._hint_type("casual vibe"))
        self.assertIsNone(muse_worker._hint_type(None))

    def test_hint_question_steers_headline_choice(self):
        # Without a hint the scorer picks the declarative phrase; a
        # "question style" hint flips the pick to the question
        # phrase (its leading stopwords are trimmed by the Batch 9
        # edge rule, so the headline reads "VIEW INSANE GUYS").
        self.assertEqual(
            muse_worker.derive_on_screen_text(self._clip(), self._segs(), {}),
            "CLIMB TO THE HIGHEST POINT")
        self.assertEqual(
            muse_worker.derive_on_screen_text(
                self._clip(), self._segs(), {"ost_hint": "question style"}),
            "VIEW INSANE GUYS")
        self.assertEqual(
            muse_worker.derive_on_screen_text(
                self._clip(), self._segs(), {"ost_hint": "statement"}),
            "CLIMB TO THE HIGHEST POINT")

    def test_optional_ost_text_is_used_as_hint(self):
        self.assertEqual(
            muse_worker.derive_on_screen_text(
                self._clip(), self._segs(),
                {"campaign_ost": "question style",
                 "campaign_ost_required": False}),
            "VIEW INSANE GUYS")

    # --- Hashtag parsing ------------------------------------------------

    def test_parse_required_hashtags(self):
        self.assertEqual(
            muse_worker.parse_required_hashtags("#laptop workflow, #Tech #LAPTOP"),
            ["#laptop", "#workflow", "#Tech"])
        self.assertEqual(muse_worker.parse_required_hashtags(None), [])
        self.assertEqual(muse_worker.parse_required_hashtags("   "), [])

    # --- Caption + hashtag application ----------------------------------

    def test_apply_required_caption_verbatim(self):
        settings = {
            "campaign_caption": "The laptop that changed my workflow.",
            "campaign_caption_required": True,
            "campaign_hashtags": "#laptop #workflow",
            "campaign_hashtags_required": True,
        }
        out = muse_worker.apply_campaign_caption(
            settings, "Some Derived Title", ["#review", "#tech"])
        self.assertEqual(out["post_caption"],
                         "The laptop that changed my workflow.")
        self.assertEqual(out["caption_source"], "required")
        self.assertEqual(out["hashtags"],
                         ["#laptop", "#workflow", "#review", "#tech"])
        self.assertEqual(out["required_items_applied"], ["caption", "hashtags"])

    def test_apply_required_hashtags_first_then_fill_to_eight(self):
        settings = {
            "campaign_hashtags": "#laptop #workflow",
            "campaign_hashtags_required": True,
        }
        auto = ["#a", "#b", "#c", "#d", "#e", "#f", "#g", "#h"]
        out = muse_worker.apply_campaign_caption(settings, "Title", auto)
        self.assertEqual(out["hashtags"],
                         ["#laptop", "#workflow", "#a", "#b", "#c", "#d", "#e", "#f"])
        self.assertEqual(len(out["hashtags"]), 8)

    def test_apply_required_hashtags_never_duplicated_by_auto(self):
        settings = {
            "campaign_hashtags": "#Laptop",
            "campaign_hashtags_required": True,
        }
        out = muse_worker.apply_campaign_caption(
            settings, "Title", ["#laptop", "#review"])
        self.assertEqual(out["hashtags"], ["#Laptop", "#review"])

    def test_apply_auto_when_nothing_required(self):
        out = muse_worker.apply_campaign_caption(
            {}, "Why This Laptop Wins", ["#laptop", "#battery"])
        self.assertEqual(out["post_caption"], "Why This Laptop Wins")
        self.assertEqual(out["caption_source"], "auto")
        self.assertEqual(out["hashtags"], ["#laptop", "#battery"])
        self.assertEqual(out["required_items_applied"], [])

    def test_apply_silent_clip_has_no_caption(self):
        out = muse_worker.apply_campaign_caption({}, None, [])
        self.assertIsNone(out["post_caption"])
        self.assertEqual(out["caption_source"], "auto")
        self.assertEqual(out["hashtags"], [])

    # --- Structured auto caption (Job 25 fix) --------------------------

    def _story_segs(self):
        # Job 25 clip 1 (live, 2026-12-02): the old auto caption was
        # just the title, "Story Started Long Ago".
        return [
            _segment(14.5, 17.5, "The story started long ago."),
            _segment(19.7, 23.1,
                     "Don't you feel that there are things "
                     "that cannot be explained?"),
            _segment(24.5, 28.5, "How should I go?"),
            _segment(29.5, 32.6,
                     "If you need me to do this, I will. "
                     "And we'll go with you."),
        ]

    def test_auto_caption_is_structured_not_the_title(self):
        segs = self._story_segs()
        title, tags = muse_worker.derive_clip_title_hashtags(segs, 14.5, 34.5)
        self.assertIsNotNone(title)
        out = muse_worker.apply_campaign_caption(
            {}, title, tags, segments=segs, start=14.5, end=34.5)
        caption = out["post_caption"]
        self.assertEqual(out["caption_source"], "auto")
        # Not the bare title, and longer than it.
        self.assertNotEqual(caption, title)
        self.assertGreater(len(caption), len(title))
        # Hook + supporting + CTA: the strongest spoken lines lead.
        self.assertIn("The story started long ago.", caption)
        self.assertIn(
            "Don't you feel that there are things "
            "that cannot be explained?", caption)
        self.assertTrue(
            caption.endswith(muse_worker._CLIP_CAPTION_CTAS),
            caption)
        # Every word outside the CTA is a word the clip actually
        # spoke — nothing invented.
        spoken = {
            w["word"].strip(".,!?\"'").lower()
            for seg in segs for w in seg["words"]
        }
        cta = next(c for c in muse_worker._CLIP_CAPTION_CTAS
                   if caption.endswith(c))
        body = caption[:-len(cta)].strip()
        for word in body.split():
            clean = word.strip(".,!?\"'").lower()
            self.assertIn(clean, spoken, word)

    def test_auto_caption_thin_window_is_none(self):
        thin = [_segment(0.0, 5.0, "And by this")]
        self.assertIsNone(
            muse_worker.derive_clip_caption(thin, 0.0, 5.0, "And By This"))
        out = muse_worker.apply_campaign_caption(
            {}, None, [], segments=thin, start=0.0, end=5.0)
        self.assertIsNone(out["post_caption"])
        self.assertEqual(out["caption_source"], "auto")

    def test_auto_caption_keeps_only_sentence_when_it_is_the_title(self):
        # One usable sentence, and it IS the title line: the
        # caption is still that sentence plus a CTA, never the
        # bare title alone.
        segs = [_segment(89.2, 95.0,
                         "I'm not using possible for God. "
                         "But this is it.")]
        title, tags = muse_worker.derive_clip_title_hashtags(segs, 89.2, 109.2)
        out = muse_worker.apply_campaign_caption(
            {}, title, tags, segments=segs, start=89.2, end=109.2)
        caption = out["post_caption"]
        self.assertIsNotNone(caption)
        self.assertNotEqual(caption, title)
        self.assertIn("I'm not using possible for God.", caption)

    def test_required_caption_still_wins_over_structured(self):
        segs = self._story_segs()
        title, tags = muse_worker.derive_clip_title_hashtags(segs, 14.5, 34.5)
        settings = {
            "campaign_caption": "The laptop that changed my workflow.",
            "campaign_caption_required": True,
        }
        out = muse_worker.apply_campaign_caption(
            settings, title, tags, segments=segs, start=14.5, end=34.5)
        self.assertEqual(out["post_caption"],
                         "The laptop that changed my workflow.")
        self.assertEqual(out["caption_source"], "required")

    def test_auto_caption_without_segments_falls_back_to_title(self):
        # Callers that pass no segments (older paths, unit callers)
        # keep the old title-only behaviour.
        out = muse_worker.apply_campaign_caption(
            {}, "Why This Laptop Wins", ["#laptop"])
        self.assertEqual(out["post_caption"], "Why This Laptop Wins")

    # --- Per-clip derivation --------------------------------------------

    def test_per_clip_derivation_uses_own_window(self):
        segs = [
            _segment(10.0, 20.0, "we climb to the highest point of the tower"),
            _segment(40.0, 50.0, "the laptop battery lasts all day long"),
        ]
        title1, tags1 = muse_worker.derive_clip_title_hashtags(segs, 10.0, 20.0)
        title2, tags2 = muse_worker.derive_clip_title_hashtags(segs, 40.0, 50.0)
        self.assertEqual(title1, "Climb To The Highest Point")
        self.assertEqual(title2, "Laptop Battery Lasts All Day")
        self.assertNotEqual(title1, title2)
        self.assertIn("#tower", tags1)
        self.assertIn("#laptop", tags2)
        self.assertNotIn("#laptop", tags1)

    def test_per_clip_silent_window_returns_none(self):
        self.assertEqual(
            muse_worker.derive_clip_title_hashtags([], 10.0, 20.0), (None, []))
        self.assertEqual(
            muse_worker.derive_clip_title_hashtags(
                self._segs(), 20.0, 20.0), (None, []))

    def test_job_level_derivation_unchanged_by_refactor(self):
        # The _top_hashtags refactor must not change the job-level
        # suggestion: same title, same tags as before.
        title, tags = muse_worker.derive_title_hashtags(self._segs(), 32.0)
        self.assertEqual(title, "Climb To The Highest Point")
        self.assertIn("#tower", tags)
        self.assertLessEqual(len(tags), 8)


class Batch13AutoGradeTests(unittest.TestCase):
    """Batch 13: automatic per-clip colour grading — the worker
    analyses each clip's frames and picks the look that suits it.
    New looks (clean / mono / vintage) join the Batch 9 set; "auto"
    is the new default; "none" still means no filter."""

    def test_new_look_filters_exist(self):
        for grade in ("clean", "mono", "vintage"):
            filt = muse_worker.colour_grade_filter(grade)
            self.assertTrue(filt, grade)
            self.assertIn("=", filt)
        # auto resolves before the filter lookup; none/unknown -> "".
        self.assertEqual(muse_worker.colour_grade_filter("auto"), "")
        self.assertEqual(muse_worker.colour_grade_filter("none"), "")
        self.assertEqual(muse_worker.colour_grade_filter("bogus"), "")

    def _solid_image(self, rgb, size=(64, 36)):
        from PIL import Image
        return Image.new("RGB", size, rgb)

    def test_measure_frame_stats_dark_and_balanced(self):
        dark = muse_worker.measure_frame_stats(self._solid_image((40, 40, 40)))
        self.assertLess(dark["luma"], 75)
        self.assertAlmostEqual(dark["contrast"], 0.0, delta=0.5)
        self.assertAlmostEqual(dark["saturation"], 0.0, delta=0.02)
        grey = muse_worker.measure_frame_stats(self._solid_image((128, 128, 128)))
        self.assertAlmostEqual(grey["luma"], 128, delta=1.0)
        self.assertAlmostEqual(grey["r_minus_b"], 0.0, delta=0.5)

    def test_measure_frame_stats_cast_and_saturation(self):
        blue = muse_worker.measure_frame_stats(self._solid_image((30, 30, 120)))
        self.assertLess(blue["r_minus_b"], -12)
        red = muse_worker.measure_frame_stats(self._solid_image((120, 30, 30)))
        self.assertGreater(red["r_minus_b"], 12)
        vivid = muse_worker.measure_frame_stats(self._solid_image((220, 30, 30)))
        self.assertGreater(vivid["saturation"], 0.7)

    def test_pick_auto_grade_branches(self):
        base = {"luma": 130.0, "contrast": 50.0, "saturation": 0.4, "r_minus_b": 0.0}
        self.assertEqual(
            muse_worker.pick_auto_grade({**base, "luma": 50.0}),
            ("clean", "dark — brightened and lifted"))
        self.assertEqual(
            muse_worker.pick_auto_grade({**base, "r_minus_b": -30.0}),
            ("warm", "cool cast — warmed up"))
        self.assertEqual(
            muse_worker.pick_auto_grade({**base, "r_minus_b": 30.0}),
            ("cool", "warm cast — cooled down"))
        self.assertEqual(
            muse_worker.pick_auto_grade(
                {**base, "contrast": 15.0, "saturation": 0.15}),
            ("vibrant", "washed out — contrast and colour boosted"))
        self.assertEqual(
            muse_worker.pick_auto_grade({**base, "saturation": 0.2}),
            ("vibrant", "flat colour — saturation boosted"))
        self.assertEqual(
            muse_worker.pick_auto_grade(base),
            ("clean", "already balanced — gentle lift only"))
        # Dark wins over a cast (priority order is documented).
        self.assertEqual(
            muse_worker.pick_auto_grade(
                {**base, "luma": 50.0, "r_minus_b": -30.0})[0], "clean")

    def test_analyse_clip_frames_fallback_never_raises(self):
        with tempfile.TemporaryDirectory() as d:
            grade, reason, stats = muse_worker.analyse_clip_frames(
                Path(d) / "missing.mp4", 0.0, 5.0, Path(d))
        self.assertEqual(grade, "clean")
        self.assertIn("failed", reason)
        self.assertEqual(stats, {})

    def test_resolve_colour_grade_modes(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            self.assertEqual(
                muse_worker.resolve_colour_grade(
                    {"colour_grade": "none"}, tmp / "x.mp4", 0.0, 5.0, tmp),
                ("none", None, {}))
            self.assertEqual(
                muse_worker.resolve_colour_grade(
                    {"colour_grade": "vibrant"}, tmp / "x.mp4", 0.0, 5.0, tmp),
                ("vibrant", None, {}))
            self.assertEqual(
                muse_worker.resolve_colour_grade(
                    {"colour_grade": "bogus"}, tmp / "x.mp4", 0.0, 5.0, tmp),
                ("none", None, {}))
            # Missing setting behaves like "none" (old jobs).
            self.assertEqual(
                muse_worker.resolve_colour_grade(
                    {}, tmp / "x.mp4", 0.0, 5.0, tmp),
                ("none", None, {}))

    def _make_colour_source(self, path, color="0x804040"):
        """A 5s muted-colour MP4 via lavfi (no audio)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi",
               "-i", f"color=c={color}:s=640x360:d=5:r=30",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_auto_resolves_on_a_real_source(self):
        # Muted dark red: luma ~83 (not dark), R-B = +64 (warm cast)
        # -> the picker must choose "cool".
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            self._make_colour_source(src)
            grade, reason, stats = muse_worker.resolve_colour_grade(
                {"colour_grade": "auto"}, src, 0.0, 5.0, tmp)
            self.assertEqual(grade, "cool")
            self.assertIn("warm cast", reason)
            self.assertGreater(stats["r_minus_b"], 12)

    def _mean_rgb(self, video_path, png_path):
        from PIL import Image, ImageStat
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-i", str(video_path), "-frames:v", "1",
               "-f", "image2", str(png_path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        img = Image.open(png_path).convert("RGB")
        return ImageStat.Stat(img).mean

    def test_auto_render_stores_grade_and_reason(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            self._make_colour_source(src)
            info = muse_worker.probe_summary(src)
            out = tmp / "auto.mp4"
            clip = {"start": 0.0, "end": 5.0}
            muse_worker.render_clip(
                src, clip,
                _settings(layout="center_crop", captions_enabled=False,
                          duration_mode="exact", duration_seconds=5,
                          colour_grade="auto"),
                [], out, info, tmp)
            self.assertEqual(clip["_batch1_stats"]["colour_grade"], "cool")
            self.assertIn("warm cast",
                          clip["_batch1_stats"]["colour_grade_reason"])
            self.assertGreater(
                clip["_batch1_stats"]["colour_grade_stats"]["r_minus_b"], 12)
            # And "none" renders with no grade and no reason.
            out2 = tmp / "off.mp4"
            clip2 = {"start": 0.0, "end": 5.0}
            muse_worker.render_clip(
                src, clip2,
                _settings(layout="center_crop", captions_enabled=False,
                          duration_mode="exact", duration_seconds=5,
                          colour_grade="none"),
                [], out2, info, tmp)
            self.assertEqual(clip2["_batch1_stats"]["colour_grade"], "none")
            self.assertIsNone(clip2["_batch1_stats"]["colour_grade_reason"])

    def test_mono_and_vintage_change_frames(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            self._make_colour_source(src)
            info = muse_worker.probe_summary(src)
            out_plain = tmp / "plain.mp4"
            clip_plain = {"start": 0.0, "end": 5.0}
            muse_worker.render_clip(
                src, clip_plain,
                _settings(layout="center_crop", captions_enabled=False,
                          duration_mode="exact", duration_seconds=5,
                          colour_grade="none"),
                [], out_plain, info, tmp)
            plain = self._mean_rgb(out_plain, tmp / "plain.png")
            for grade, out_name in (("mono", "mono.mp4"),
                                    ("vintage", "vintage.mp4")):
                out = tmp / out_name
                clip = {"start": 0.0, "end": 5.0}
                muse_worker.render_clip(
                    src, clip,
                    _settings(layout="center_crop", captions_enabled=False,
                              duration_mode="exact", duration_seconds=5,
                              colour_grade=grade),
                    [], out, info, tmp)
                self.assertEqual(clip["_batch1_stats"]["colour_grade"], grade)
                shifted = self._mean_rgb(out, tmp / f"{grade}.png")
                shift = sum(abs(a - b) for a, b in zip(plain, shifted))
                self.assertGreater(shift, 3.0,
                                   f"{grade}: plain {plain} vs {shifted}")
            # Mono really is grey: R, G, B within a few levels.
            mono = self._mean_rgb(tmp / "mono.mp4", tmp / "mono2.png")
            self.assertLess(max(mono) - min(mono), 8.0, f"mono RGB {mono}")

    def test_ready_note_reports_grade_and_quality(self):
        rendered = [
            {"_batch1_stats": {
                "colour_grade": "vibrant",
                "colour_grade_reason": "washed out — contrast and colour boosted",
                "quality_mode": "high", "quality_encode": "slow/CRF 16"}},
            {"_batch1_stats": {
                "colour_grade": "clean",
                "colour_grade_reason": "already balanced — gentle lift only",
                "quality_mode": "high", "quality_encode": "slow/CRF 16"}},
        ]
        note = muse_worker._ready_note([{}, {}], 2, [], rendered=rendered)
        self.assertIsNotNone(note)
        self.assertIn(
            "Colour grade: Clip 1: Vibrant (washed out — contrast and colour boosted); "
            "Clip 2: Clean (already balanced — gentle lift only).", note)
        self.assertIn("Quality: High (slow/CRF 16).", note)
        # A manual look collapses to one line; Standard adds no line.
        rendered2 = [
            {"_batch1_stats": {
                "colour_grade": "warm", "colour_grade_reason": None,
                "quality_mode": "standard", "quality_encode": "medium/CRF 18"}},
            {"_batch1_stats": {
                "colour_grade": "warm", "colour_grade_reason": None,
                "quality_mode": "standard", "quality_encode": "medium/CRF 18"}},
        ]
        note2 = muse_worker._ready_note([{}, {}], 2, [], rendered=rendered2)
        self.assertIn("Colour grade: Warm applied to all 2 clip(s).", note2 or "")
        self.assertNotIn("Quality:", note2 or "")


class Batch13QualityTests(unittest.TestCase):
    """Batch 13 quality boost v2: the Draft/Standard/High selector
    finally drives the encoder (before this batch the worker ignored
    it and always rendered veryfast/CRF 18)."""

    def test_quality_encode_params(self):
        self.assertEqual(muse_worker.quality_encode_params({"quality": "draft"}),
                         ("fast", "20"))
        self.assertEqual(muse_worker.quality_encode_params({"quality": "standard"}),
                         ("medium", "18"))
        self.assertEqual(muse_worker.quality_encode_params({"quality": "high"}),
                         ("slow", "16"))
        self.assertEqual(muse_worker.quality_encode_params({}),
                         ("medium", "18"))
        self.assertEqual(muse_worker.quality_encode_params({"quality": "bogus"}),
                         ("medium", "18"))
        self.assertEqual(muse_worker.quality_encode_params({"quality": "High"}),
                         ("slow", "16"))

    def test_scale_expr_flags(self):
        expr = muse_worker.scale_expr(1080, 1920)
        self.assertIn("flags=lanczos+accurate_rnd+full_chroma_int", expr)
        self.assertTrue(expr.startswith("scale=1080:1920:"))
        extra = muse_worker.scale_expr(
            1080, 1920, "force_original_aspect_ratio=decrease")
        self.assertIn("force_original_aspect_ratio=decrease", extra)
        self.assertIn("flags=lanczos+accurate_rnd+full_chroma_int", extra)

    def test_quality_modes_render_and_record_stats(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi",
                   "-i", "color=c=0x804040:s=640x360:d=5:r=30",
                   "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                   "-pix_fmt", "yuv420p", str(src)]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            info = muse_worker.probe_summary(src)
            for quality, preset, crf in (("draft", "fast", "20"),
                                         ("high", "slow", "16")):
                out = tmp / f"{quality}.mp4"
                clip = {"start": 0.0, "end": 5.0}
                muse_worker.render_clip(
                    src, clip,
                    _settings(layout="center_crop", captions_enabled=False,
                              duration_mode="exact", duration_seconds=5,
                              quality=quality, colour_grade="none"),
                    [], out, info, tmp)
                self.assertTrue(out.exists())
                self.assertGreater(out.stat().st_size, 0)
                self.assertEqual(clip["_batch1_stats"]["quality_mode"], quality)
                self.assertEqual(clip["_batch1_stats"]["quality_encode"],
                                 f"{preset}/CRF {crf}")

    def test_render_command_has_denoise_and_quality_flags(self):
        # Capture the real ffmpeg command (delegating to the real run)
        # and assert the Batch 13 chain is in it.
        seen: list[list[str]] = []
        real_run = muse_worker.run

        def _recording_run(cmd, timeout=None):
            seen.append(list(cmd))
            return real_run(cmd, timeout=timeout)

        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi",
                   "-i", "color=c=0x804040:s=640x360:d=5:r=30",
                   "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                   "-pix_fmt", "yuv420p", str(src)]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            info = muse_worker.probe_summary(src)
            out = tmp / "q.mp4"
            clip = {"start": 0.0, "end": 5.0}
            with mock.patch.object(muse_worker, "run", _recording_run):
                muse_worker.render_clip(
                    src, clip,
                    _settings(layout="center_crop", captions_enabled=False,
                              duration_mode="exact", duration_seconds=5,
                              quality="high", colour_grade="none"),
                    [], out, info, tmp)
            self.assertTrue(out.exists())
            joined = " ".join(" ".join(c) for c in seen)
            self.assertIn("hqdn3d=1.5:1.5:4:3", joined)
            self.assertIn("unsharp=5:5:0.7:5:5:0.0", joined)
            self.assertIn("flags=lanczos+accurate_rnd+full_chroma_int", joined)
            self.assertIn("-preset slow", joined)
            self.assertIn("-crf 16", joined)

class Batch13LayoutRatioTests(unittest.TestCase):
    """Batch 13 addition 11 (2026-11-25): the Layout section no longer
    vanishes off 9:16. Every layout chain is parameterised by the
    target canvas (tw/th) instead of hardcoding the 9:16 frame, the
    wizard shows only the layouts that genuinely render on the chosen
    ratio, and anything else falls back to centre crop — never faked.
    9:16 outputs are byte-identical to before (split 864+1056,
    framed 1020x1813, closeup 16:9 crop)."""

    BOX = (0.20, 0.30, 0.05, 0.08)  # small inset face, left of centre
    DEMO = (Path(__file__).resolve().parents[3]
            / "demo" / "demo-source-3min.mp4")

    def _chains(self, layout, ratio, tw, th, face_box=BOX, sw=1280, sh=720):
        return muse_worker.build_layout_chains(
            Path("no-such-file.mp4"), sw, sh, tw, th, ratio, layout,
            10.0, 5.0, face_box=face_box)

    def _joined(self, *args, **kwargs):
        return ";".join(self._chains(*args, **kwargs))

    def test_allowed_layouts_per_ratio(self):
        self.assertEqual(len(muse_worker.allowed_layouts_for_ratio("9:16")), 10)
        self.assertEqual(len(muse_worker.allowed_layouts_for_ratio("4:5")), 10)
        self.assertEqual(set(muse_worker.allowed_layouts_for_ratio("9:16")),
                         set(muse_worker.allowed_layouts_for_ratio("4:5")))
        agnostic = {"center_crop", "blur_fill", "gradient_fill",
                    "letterbox", "face_closeup", "framed"}
        self.assertEqual(set(muse_worker.allowed_layouts_for_ratio("16:9")), agnostic)
        self.assertEqual(set(muse_worker.allowed_layouts_for_ratio("1:1")), agnostic)
        self.assertEqual(set(muse_worker.allowed_layouts_for_ratio("bogus")), agnostic)

    def test_resolve_layout_falls_back_only_when_it_must(self):
        self.assertEqual(muse_worker.resolve_layout("split", "4:5"), "split")
        self.assertEqual(muse_worker.resolve_layout("pip_facecam", "4:5"), "pip_facecam")
        self.assertEqual(muse_worker.resolve_layout("streamer_full", "9:16"), "streamer_full")
        self.assertEqual(muse_worker.resolve_layout("stacked", "4:5"), "stacked")
        self.assertEqual(muse_worker.resolve_layout("split", "16:9"), "center_crop")
        self.assertEqual(muse_worker.resolve_layout("pip_facecam", "1:1"), "center_crop")
        self.assertEqual(muse_worker.resolve_layout("streamer_full", "16:9"), "center_crop")
        self.assertEqual(muse_worker.resolve_layout("stacked", "1:1"), "center_crop")
        self.assertEqual(muse_worker.resolve_layout("blur_fill", "16:9"), "blur_fill")
        self.assertEqual(muse_worker.resolve_layout("framed", "1:1"), "framed")
        self.assertEqual(muse_worker.resolve_layout("face_closeup", "16:9"), "face_closeup")
        self.assertEqual(muse_worker.resolve_layout("nope", "9:16"), "center_crop")
        self.assertEqual(muse_worker.resolve_layout(None, "16:9"), "center_crop")

    def test_closeup_size_follows_target_ratio(self):
        # 9:16: unchanged from the Batch 9 formula (320 wide, 16:9 tall).
        cw, ch = muse_worker._closeup_size(self.BOX, 1280, 720)
        self.assertEqual((cw, ch), (320, 568))
        # 16:9: the crop itself is 16:9, so scaling to the frame cannot stretch.
        cw, ch = muse_worker._closeup_size(self.BOX, 1280, 720, 1920, 1080)
        self.assertEqual((cw, ch), (320, 180))
        # 1:1: square crop.
        cw, ch = muse_worker._closeup_size(self.BOX, 1280, 720, 1080, 1080)
        self.assertEqual((cw, ch), (320, 320))

    def test_split_panels_scale_with_frame_height(self):
        # 9:16 unchanged: 864 + 1056.
        joined = self._joined("split", "9:16", 1080, 1920)
        self.assertIn("scale=1080:864", joined)
        self.assertIn("scale=1080:1056", joined)
        self.assertIn("vstack", joined)
        # 4:5: 45% / 55% of 1350 -> 607 + 743.
        joined = self._joined("split", "4:5", 1080, 1350)
        self.assertIn("scale=1080:607", joined)
        self.assertIn("scale=1080:743", joined)
        self.assertIn("vstack", joined)

    def test_split_off_portrait_falls_back_to_centre_crop(self):
        joined = self._joined("split", "16:9", 1920, 1080)
        self.assertNotIn("vstack", joined)
        self.assertIn("scale=1920:1080", joined)

    def test_agnostic_layouts_use_target_size(self):
        joined = self._joined("blur_fill", "16:9", 1920, 1080)
        self.assertIn("scale=1920:1080:flags=lanczos+accurate_rnd+full_chroma_int:"
                      "force_original_aspect_ratio=increase", joined)
        self.assertIn("gblur=sigma=40", joined)
        joined = self._joined("gradient_fill", "1:1", 1080, 1080)
        self.assertIn("gradients=size=1080x1080", joined)
        joined = self._joined("letterbox", "16:9", 1920, 1080)
        self.assertIn("pad=1920:1080", joined)
        # framed: 30px side / ~53px top-bottom margins on any canvas.
        joined = self._joined("framed", "1:1", 1080, 1080)
        self.assertIn("scale=1020:973", joined)
        self.assertIn("pad=1080:1080:30:53", joined)
        # framed at 9:16 is unchanged (1020x1813).
        joined = self._joined("framed", "9:16", 1080, 1920)
        self.assertIn("scale=1020:1813", joined)
        # face_closeup at 16:9 crops 16:9 (320x180 for this box), no stretch.
        joined = self._joined("face_closeup", "16:9", 1920, 1080)
        self.assertIn("crop=320:180:", joined)
        self.assertIn("scale=1920:1080", joined)

    def _render(self, layout, ratio, tmp):
        info = muse_worker.probe_summary(self.DEMO)
        out = tmp / f"{layout}-{ratio.replace(':', 'x')}.mp4"
        settings = _settings(layout=layout, aspect_ratio=ratio,
                             captions_enabled=False)
        muse_worker.render_clip(self.DEMO, {"start": 10.0, "end": 15.0},
                                settings, [], out, info, tmp)
        self.assertTrue(out.exists(), f"{layout}@{ratio}: no output file")
        rendered = muse_worker.probe_summary(out)
        self.assertEqual((rendered["width"], rendered["height"]),
                         muse_worker.RATIO_TARGETS[ratio],
                         f"{layout}@{ratio}: wrong output size")
        self.assertAlmostEqual(rendered["duration"], 5.0, delta=0.5,
                               msg=f"{layout}@{ratio}: wrong duration")
        return out

    def test_layouts_render_on_every_ratio(self):
        if not self.DEMO.exists():
            self.skipTest(f"demo source missing: {self.DEMO}")
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            self._render("blur_fill", "16:9", tmp)
            self._render("framed", "1:1", tmp)
            self._render("split", "4:5", tmp)


class Batch14CampaignParsedTests(unittest.TestCase):
    """Batch 14 (2026-11-25): the campaign brief is parsed by the
    backend (CampaignBriefParser, PHP) and stored on the job as
    settings.campaign_parsed — the worker reads the parse, it never
    re-parses the raw brief. These tests cover the worker's side:
    example-caption rotation, the required-caption precedence,
    music-bed suppression when the brief forbids it, and the
    one-shot reference-video analysis."""

    DEMO = (Path(__file__).resolve().parents[3]
            / "demo" / "demo-source-3min.mp4")

    def _parsed_settings(self, **overrides):
        settings = {
            "campaign_parsed": {
                "ost": {"required": True, "must_include": True,
                        "choices": ["is you okay??",
                                    "me leaving the function at 10:01",
                                    "my calendar vs my bank account"]},
                "caption": {"required": False, "verbatim": None,
                            "examples": ["When the backflip does not go to plan",
                                         "Me leaving before it gets weird",
                                         "Some days you just ain’t got time"]},
                "hashtags": [],
                "audio": {"required": True, "links": []},
                "reference_videos": [],
                "music_allowed": False,
            },
            "campaign_ost": "is you okay??",
            "campaign_ost_required": True,
        }
        settings.update(overrides)
        return settings

    # --- Example caption rotation -------------------------------------

    def test_example_captions_rotate_across_clips(self):
        settings = self._parsed_settings()
        examples = ["When the backflip does not go to plan",
                    "Me leaving before it gets weird",
                    "Some days you just ain’t got time"]
        for index, expected in [(0, examples[0]), (1, examples[1]),
                                (2, examples[2]), (3, examples[0]),
                                (4, examples[1])]:
            out = muse_worker.apply_campaign_caption(
                settings, "Derived Title", ["#clip"], clip_index=index)
            self.assertEqual(out["post_caption"], expected,
                             f"clip_index {index} should get {expected!r}")
            self.assertEqual(out["caption_source"], "example")

    def test_required_caption_still_wins_over_examples(self):
        settings = self._parsed_settings(
            campaign_caption="The exact required caption.",
            campaign_caption_required=True)
        out = muse_worker.apply_campaign_caption(
            settings, "Derived Title", [], clip_index=1)
        self.assertEqual(out["post_caption"], "The exact required caption.")
        self.assertEqual(out["caption_source"], "required")

    def test_auto_caption_when_no_examples_and_nothing_required(self):
        settings = {"campaign_parsed": {"caption": {"examples": []}}}
        out = muse_worker.apply_campaign_caption(
            settings, "Derived Title", ["#clip"], clip_index=2)
        self.assertEqual(out["post_caption"], "Derived Title")
        self.assertEqual(out["caption_source"], "auto")

    def test_required_ost_is_the_parsed_first_choice(self):
        # The backend derives campaign_ost from the parse (first
        # choice); the worker burns that derived value verbatim.
        self.assertEqual(
            muse_worker._required_campaign_ost(self._parsed_settings()),
            "is you okay??")
        self.assertIsNone(
            muse_worker._required_campaign_ost(
                self._parsed_settings(campaign_ost_required=False)))

    # --- Music-bed suppression -----------------------------------------

    def test_music_bed_suppressed_when_brief_forbids_it(self):
        # The download must NEVER be attempted — the API raises if
        # it is called at all.
        class _Api:
            def download_brand_asset(self, url, dest):
                raise AssertionError("must not download when the brief forbids music")

        job = {"id": 1, "music_bed_url": "http://x/bed",
               "music_bed_name": "bed.mp3",
               "settings": self._parsed_settings()}
        path, name, note = muse_worker._download_music_bed(
            _Api(), job, Path("/tmp"))
        self.assertIsNone(path)
        self.assertEqual(name, "bed.mp3")
        self.assertIn("brief forbids background music", note)

    def test_music_bed_suppressed_when_brief_does_not_require_it(self):
        # Batch 19 campaign-strict guard (supersedes the old Batch 14
        # "attempt unless forbidden" rule): a campaign job skips the
        # music bed unless the brief EXPLICITLY requires it. "Allowed"
        # is not "required" — the download must NEVER be attempted.
        class _Api:
            def download_brand_asset(self, url, dest):
                raise AssertionError("must not download when the brief does not require a bed")

        job = {"id": 1, "music_bed_url": "http://x/bed",
               "music_bed_name": "bed.mp3",
               "settings": {"campaign_parsed": {"music_allowed": True}}}
        path, name, note = muse_worker._download_music_bed(
            _Api(), job, Path("/tmp"))
        self.assertIsNone(path)
        self.assertEqual(name, "bed.mp3")
        self.assertIn("does not ask for a music bed", note)

    def test_music_bed_attempted_when_brief_requires_it(self):
        # The guard's exception: an explicit "background music
        # required" in the brief means the download IS attempted
        # (and a failed download is reported honestly).
        class _Api:
            def download_brand_asset(self, url, dest):
                raise RuntimeError("HTTP 404")

        job = {"id": 1, "music_bed_url": "http://x/bed",
               "music_bed_name": "bed.mp3",
               "settings": {"campaign_parsed": {"music_allowed": True},
                            "campaign_brief": "Use the official sound. Background music required."}}
        path, name, note = muse_worker._download_music_bed(
            _Api(), job, Path("/tmp"))
        self.assertIsNone(path)
        self.assertIn("download failed", note)

    # --- Reference-video analysis --------------------------------------

    def test_analyse_reference_file_on_demo(self):
        if not self.DEMO.exists():
            self.skipTest(f"demo source missing: {self.DEMO}")
        out = muse_worker._analyse_reference_file(self.DEMO)
        self.assertNotIn("error", out)
        self.assertEqual(out["aspect"], "16:9")
        self.assertEqual((out["width"], out["height"]), (1280, 720))
        self.assertAlmostEqual(out["duration"], 170.02, delta=1.0)
        self.assertTrue(out["has_audio"])
        self.assertIsInstance(out["cuts"], int)
        self.assertGreaterEqual(out["cuts"], 0)
        self.assertGreater(out["avg_shot_seconds"], 0)

    def test_analyse_reference_video_failure_is_an_error_not_a_raise(self):
        class _Api:
            pass

        with tempfile.TemporaryDirectory() as tmp:
            out = muse_worker._analyse_reference_video(
                _Api(), {"id": 1}, Path(tmp),
                "https://example.invalid/reference.mp4")
        self.assertEqual(out["url"], "https://example.invalid/reference.mp4")
        self.assertIn("error", out)
        self.assertIsInstance(out["error"], str)
        self.assertTrue(out["error"])


class Batch15ViralIntelligenceTests(unittest.TestCase):
    """Batch 15 (2026-11-28): Hook Score, Retention curve, Pattern
    interrupts, Loop-perfect clips, Clip performance tracking
    (worker side). Scores here are estimates from measured signals —
    the tests pin the measurement, never a claim about virality."""

    def _manual_segment(self, start, end, pairs):
        words = [{"start": s, "end": e, "word": w} for s, e, w in pairs]
        return {"start": start, "end": end,
                "text": " ".join(w[2] for w in pairs), "words": words}

    def _make_clip(self, path, duration=12, freq=440):
        """A real MP4: green frames + a sine tone (no silence gaps)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c=green:s=640x360:d={duration}:r=30",
               "-f", "lavfi", "-i", f"sine=frequency={freq}:duration={duration}",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    # --- Hook score ---

    def test_hook_score_dense_question_face_scores_100(self):
        # 9 words in the first 3s, a question, a loud opening, a face
        # in the first frames: every hook signal maxed out.
        segments = [_segment(
            0.0, 3.0, "Did you know this changes everything right now today?")]
        energy = [0.9] * 3 + [0.3] * 30
        face = [(t, 0.05) for t in range(0, 60, 3)]
        score, reason = muse_worker._hook_score(
            segments, energy, face, 0.0, 20.0)
        self.assertEqual(score, 100)
        self.assertIn("9 word(s) in first 3s", reason)
        self.assertIn("opens with a question", reason)
        self.assertIn("face on screen", reason)
        self.assertIn("opening louder than clip average", reason)

    def test_hook_score_silent_window_is_zero_and_honest(self):
        score, reason = muse_worker._hook_score(
            [], [0.0] * 30, [], 0.0, 20.0)
        self.assertEqual(score, 0)
        self.assertIn("no speech in first 3s", reason)
        self.assertIn("no audio to measure", reason)

    def test_hook_score_question_worth_fifteen_points(self):
        # Same dense loud opening, same face — the only difference is
        # the question mark, worth exactly the 0.15 question weight.
        q = [_segment(
            0.0, 3.0, "Did you know this changes everything right now today?")]
        s = [_segment(
            0.0, 3.0, "Did you know this changes everything right now today.")]
        energy = [0.9] * 3 + [0.3] * 30
        face = [(t, 0.05) for t in range(0, 60, 3)]
        q_score, _ = muse_worker._hook_score(q, energy, face, 0.0, 20.0)
        s_score, _ = muse_worker._hook_score(s, energy, face, 0.0, 20.0)
        self.assertEqual(q_score - s_score, 15)

    # --- Retention curve ---

    def test_retention_curve_length_matches_clip_duration(self):
        segments = [_segment(0.0, 60.0, " ".join(["word"] * 60))]
        curve = muse_worker._retention_curve(
            segments, [0.5] * 60, [(t, 0.01) for t in range(0, 60)],
            10.0, 40.0)
        self.assertEqual(len(curve), 30)
        for value in curve:
            self.assertIsInstance(value, int)
            self.assertGreaterEqual(value, 0)
            self.assertLessEqual(value, 100)
        short = muse_worker._retention_curve(
            segments, [0.5] * 60, [(t, 0.01) for t in range(0, 60)],
            5.4, 25.4)
        self.assertEqual(len(short), 20)

    def test_retention_curve_speech_second_beats_silent_second(self):
        # 12 words packed into seconds 12-14 of the window; flat
        # energy and a still face everywhere else. The speech second
        # is 0.40 speech + 0.30 energy = 70; a silent second is 0.30
        # energy alone = 30.
        segments = [_segment(
            10.0, 13.0,
            "one two three four five six seven eight nine ten eleven twelve")]
        curve = muse_worker._retention_curve(
            segments, [0.5] * 60, [(t, 0.01) for t in range(0, 60)],
            10.0, 40.0)
        self.assertEqual(curve[2], 70)
        self.assertEqual(curve[10], 30)

    # --- Hook term in ranking ---

    def test_hook_term_in_ranking_prefers_question_opening(self):
        # Two 30s speech stretches, same density/energy, no face: the
        # only difference is the question in the first window's
        # opening 3s. The question window must win the single slot.
        seg1 = _segment(0.0, 30.0, "Why now? " + " ".join(["filler"] * 22))
        seg2 = _segment(60.0, 90.0, "This now. " + " ".join(["filler"] * 22))
        clips = muse_worker.select_highlights(
            [seg1, seg2], 200.0, _settings(clip_count=1, duration_seconds=30),
            [0.05] * 200, [])
        self.assertEqual(len(clips), 1)
        self.assertLess(clips[0]["start"], 1.0)

    # --- Pattern interrupts ---

    def test_pattern_interrupt_moments_skips_zoom_covered_marks(self):
        # A zoom event [5,7] covers the 4s mark (expanded ±1s) and the
        # 8s mark sits exactly 1.0s after it ends, which still counts
        # as "within ±1s" (the boundary is inclusive).
        self.assertEqual(
            muse_worker.pattern_interrupt_moments(20.0, [(5.0, 7.0)]),
            [(12.0, 12.4), (16.0, 16.4)])
        self.assertEqual(
            muse_worker.pattern_interrupt_moments(10.0, []),
            [(4.0, 4.4), (8.0, 8.4)])
        self.assertEqual(muse_worker.pattern_interrupt_moments(4.0, []), [])
        self.assertEqual(
            muse_worker.pattern_interrupt_moments(4.4, []), [(4.0, 4.4)])

    def test_zoompan_filter_custom_zoom_and_ease(self):
        custom = muse_worker.zoompan_filter(
            [(2.0, 2.4)], 1080, 1920, zoom=0.05, ease=0.2)
        self.assertIn("1+0.05*", custom)
        self.assertIn("/0.2", custom)
        default = muse_worker.zoompan_filter([(2.0, 2.4)], 1080, 1920)
        self.assertIn("1+0.08*", default)
        self.assertIn("/0.5", default)

    # --- Loop-perfect ---

    def test_loop_fade_filters(self):
        self.assertEqual(
            muse_worker.loop_fade_filters(20.0),
            ",afade=t=in:st=0:d=0.3,afade=t=out:st=19.700:d=0.3")
        self.assertEqual(muse_worker.loop_fade_filters(0.5), "")

    def test_match_loop_end_picks_closest_luma_in_bounds(self):
        # Fake luma peaks at t=5.2 (far from the start frame's luma
        # at t=0); the closest in-bounds candidate is 4.65 — the
        # exact-mode edge (target − 0.35s: 0.6s tolerance less the
        # 0.25s render margin, job 117).
        with mock.patch.object(
                muse_worker, "_frame_luma",
                side_effect=lambda _s, t, _d: 100 - abs(t - 5.2) * 10):
            end, matched = muse_worker.match_loop_end(
                Path("clip.mp4"), 0.0, 5.0,
                _settings(duration_mode="exact", duration_seconds=5),
                10.0, Path("/tmp"))
        self.assertEqual((end, matched), (4.65, True))

    def test_match_loop_end_returns_end_when_frames_unreadable(self):
        with mock.patch.object(muse_worker, "_frame_luma",
                               return_value=None):
            end, matched = muse_worker.match_loop_end(
                Path("clip.mp4"), 0.0, 5.0,
                _settings(duration_mode="exact", duration_seconds=5),
                10.0, Path("/tmp"))
        self.assertEqual((end, matched), (5.0, False))

    def test_match_loop_end_never_leaves_mode_bounds(self):
        # Fake luma pulls hardest at t=9.9 — far outside the exact
        # search range — so the match must stop at the edge. The
        # edge is target ± (0.6s tolerance − 0.25s render margin):
        # stopping at the full tolerance let a 19.44s window render
        # as 19.31s and fail validate_clip (job 117).
        with mock.patch.object(
                muse_worker, "_frame_luma",
                side_effect=lambda _s, t, _d: abs(t - 9.9)):
            end, matched = muse_worker.match_loop_end(
                Path("clip.mp4"), 0.0, 5.0,
                _settings(duration_mode="exact", duration_seconds=5),
                10.0, Path("/tmp"))
        self.assertTrue(matched)
        self.assertGreaterEqual(end, 4.65)
        self.assertLessEqual(end, 5.35)

    def test_match_loop_end_reserves_render_margin_below_target(self):
        # Fake luma pulls hardest at t=0 — below the window — so the
        # match wants the shortest end allowed. It must stop at
        # target − 0.35s (4.65), never at the old target − 0.6s
        # (4.4): a 4.4s window renders shorter still and fails
        # validate_clip (job 117).
        with mock.patch.object(
                muse_worker, "_frame_luma",
                side_effect=lambda _s, t, _d: abs(t - 0.0)):
            end, matched = muse_worker.match_loop_end(
                Path("clip.mp4"), 0.0, 5.0,
                _settings(duration_mode="exact", duration_seconds=5),
                10.0, Path("/tmp"))
        self.assertTrue(matched)
        self.assertEqual(end, 4.65)

    # --- Render integration (real ffmpeg) ---

    def test_render_with_pattern_interrupts_bakes_pulse_in_filter_chain(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_clip(src, duration=12)
            info = muse_worker.probe_summary(src)
            out = tmp / "pi.mp4"
            clip = {"start": 0.0, "end": 10.0}
            # pattern_interrupts absent = default ON; auto-zoom off so
            # the interrupt stage is the only zoompan in the chain.
            settings = _settings(duration_seconds=10, clip_count=1,
                                 layout="center_crop", captions_enabled=False,
                                 auto_zoom=False)
            muse_worker.render_clip(src, clip, settings, [], out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["pattern_interrupts"], 2)
            self.assertIn("1+0.05*", stats["filter_complex"])
            self.assertTrue(out.exists())
            validated = muse_worker.validate_clip(
                out, {"settings": settings}, info)
            self.assertAlmostEqual(validated["duration"], 10.0, delta=0.5)

    def test_render_with_loop_perfect_bakes_fades_and_validates(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_clip(src, duration=12)
            info = muse_worker.probe_summary(src)
            out = tmp / "loop.mp4"
            clip = {"start": 0.0, "end": 10.0}
            settings = _settings(duration_seconds=10, clip_count=1,
                                 layout="center_crop", captions_enabled=False,
                                 auto_zoom=False, pattern_interrupts=False,
                                 loop_perfect=True)
            muse_worker.render_clip(src, clip, settings, [], out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertTrue(stats["loop_fades"])
            # The plain audio path puts the fades in the -af argument
            # (stashed as audio_filter), not in filter_complex.
            self.assertIn("afade=t=in:st=0:d=0.3", stats["audio_filter"])
            self.assertIn("afade=t=out:st=9.700:d=0.3",
                          stats["audio_filter"])
            self.assertTrue(out.exists())
            validated = muse_worker.validate_clip(
                out, {"settings": settings}, info)
            self.assertAlmostEqual(validated["duration"], 10.0, delta=0.5)

    def test_render_pattern_interrupts_off_adds_no_pulse(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_clip(src, duration=12)
            info = muse_worker.probe_summary(src)
            out = tmp / "off.mp4"
            clip = {"start": 0.0, "end": 10.0}
            settings = _settings(duration_seconds=10, clip_count=1,
                                 layout="center_crop", captions_enabled=False,
                                 auto_zoom=False, pattern_interrupts=False)
            muse_worker.render_clip(src, clip, settings, [], out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["pattern_interrupts"], 0)
            self.assertNotIn("zoompan", stats["filter_complex"])



class Batch16CaptionIntelligenceTests(unittest.TestCase):
    """Batch 16 (2026-11-28): Captions/Text Intelligence — face-aware
    captions, speaker colours, emotion emphasis, dynamic headlines,
    scroll-stopper first frame. All measured signal, never guessed:
    the tests pin the measurement, never a claim about virality."""

    def _sine(self, freq, seconds, rate=16000, amp=0.5):
        import numpy as np
        t = np.arange(0, int(seconds * rate)) / rate
        return (amp * np.sin(2 * np.pi * freq * t)).astype(np.float64)

    def _seg(self, start, end, text):
        words = text.split()
        span = (end - start) / max(1, len(words))
        ws = [{"start": start + i * span, "end": start + (i + 1) * span,
               "word": w} for i, w in enumerate(words)]
        return {"start": start, "end": end, "text": text, "words": ws}

    def _two_voice_segments(self):
        return [self._seg(0.0, 8.0, "We climbed the tower in the morning light."),
                self._seg(9.0, 18.0, "The view from the top was absolutely insane today.")]

    def _two_voice_audio(self):
        import numpy as np
        return np.concatenate([self._sine(120, 8), self._sine(240, 12)])

    def _make_two_voice_clip(self, path, duration=20):
        """A real MP4: green frames + 120 Hz tone for 8s, then 240 Hz."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c=green:s=640x360:d={duration}:r=30",
               "-f", "lavfi", "-i", "sine=frequency=120:duration=8",
               "-f", "lavfi", "-i", "sine=frequency=240:duration=12",
               "-filter_complex", "[1:a][2:a]concat=n=2:v=0:a=1[a]",
               "-map", "0:v", "-map", "[a]",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               str(path)]
        subprocess.run(cmd, check=True, timeout=120)

    # -- pitch (F0) ---------------------------------------------------
    def test_median_f0_recovers_sine_pitch(self):
        self.assertAlmostEqual(muse_worker._median_f0(self._sine(120, 2.0), 16000),
                               120, delta=5)
        self.assertAlmostEqual(muse_worker._median_f0(self._sine(220, 2.0), 16000),
                               220, delta=5)

    def test_median_f0_silence_is_none(self):
        import numpy as np
        self.assertIsNone(muse_worker._median_f0(np.zeros(32000), 16000))

    # -- speaker clustering -------------------------------------------
    def test_cluster_two_clear_voices(self):
        labels, n = muse_worker._cluster_speakers(
            [{"f0": 120.0, "rms": 0.5}, {"f0": 240.0, "rms": 0.5}])
        self.assertEqual(n, 2)
        self.assertEqual(labels, {0: 0, 1: 1})

    def test_cluster_close_voices_are_one(self):
        labels, n = muse_worker._cluster_speakers(
            [{"f0": 120.0, "rms": 0.5}, {"f0": 130.0, "rms": 0.5}])
        self.assertEqual(n, 1)
        self.assertEqual(labels, {})

    def test_cluster_three_groups(self):
        feats = [{"f0": f, "rms": 0.5} for f in
                 (120.0, 121.0, 180.0, 181.0, 260.0, 261.0)]
        labels, n = muse_worker._cluster_speakers(feats)
        self.assertEqual(n, 3)
        self.assertEqual(sorted(set(labels.values())), [0, 1, 2])

    def test_analyse_two_voice_job(self):
        clips = [{"start": 0.0, "end": 20.0}]
        muse_worker._analyse_caption_intelligence(
            self._two_voice_segments(), self._two_voice_audio(), clips)
        self.assertEqual(clips[0]["_speaker_count"], 2)
        self.assertEqual(clips[0]["_speaker_spans"],
                         [(0.0, 8.0, 0), (9.0, 18.0, 1)])

    # -- face-aware decision ------------------------------------------
    def test_face_bottom_face_moves_captions_to_top(self):
        boxes = [(0.0, (0.5, 0.85, 0.26, 0.26))]
        self.assertEqual(
            muse_worker._face_caption_decision(
                boxes, 0.0, "bottom", "blur_fill", 1080, 1920, 1080, 1920),
            "top")

    def test_face_centre_face_leaves_captions(self):
        boxes = [(0.0, (0.5, 0.5, 0.26, 0.26))]
        self.assertIsNone(
            muse_worker._face_caption_decision(
                boxes, 0.0, "bottom", "blur_fill", 1080, 1920, 1080, 1920))

    def test_face_tiny_face_never_moves(self):
        boxes = [(0.0, (0.5, 0.85, 0.04, 0.04))]
        self.assertIsNone(
            muse_worker._face_caption_decision(
                boxes, 0.0, "bottom", "blur_fill", 1080, 1920, 1080, 1920))

    def test_face_top_face_moves_top_captions_down(self):
        boxes = [(0.0, (0.5, 0.15, 0.26, 0.26))]
        self.assertEqual(
            muse_worker._face_caption_decision(
                boxes, 0.0, "top", "blur_fill", 1080, 1920, 1080, 1920),
            "bottom")

    def test_face_nearby_none_sample_does_not_veto_a_face(self):
        # Regression (parent-found, Batch 16): a no-face sample nearer
        # in time than the face sample used to clobber it, so a face
        # 0.7s from the phrase never moved the captions on fast-cut
        # sources. The nearest FACE within 1.5s decides; only the
        # absence of any face nearby leaves the captions put.
        boxes = [(5.0, (0.5, 0.85, 0.26, 0.26)),
                 (6.0, None),
                 (7.0, (0.5, 0.85, 0.26, 0.42))]
        self.assertEqual(
            muse_worker._face_caption_decision(
                boxes, 6.26, "bottom", "center_crop", 640, 360, 720, 1280),
            "top")
        self.assertIsNone(
            muse_worker._face_caption_decision(
                [(5.0, None), (6.0, None)], 6.26, "bottom",
                "center_crop", 640, 360, 720, 1280))

    # -- emotion emphasis ---------------------------------------------
    def test_emphasis_flat_signal_picks_nothing(self):
        spans = muse_worker._emphasis_word_spans(
            self._two_voice_segments(), self._two_voice_audio(),
            start=0.0, end=20.0)
        self.assertEqual(spans, [])

    def test_emphasis_loud_word_picked(self):
        audio = self._two_voice_audio()
        audio[int(2.0 * 16000):int(3.0 * 16000)] *= 2.0
        spans = muse_worker._emphasis_word_spans(
            self._two_voice_segments(), audio, start=0.0, end=20.0)
        self.assertEqual(spans, [(2.0, 3.0)])

    def test_emphasis_capped_at_twenty_percent(self):
        import numpy as np
        audio = self._two_voice_audio()
        # Every word loud: double the whole track — nothing stands
        # out, so nothing is picked (relative measure, not absolute).
        audio = audio * 2.0
        spans = muse_worker._emphasis_word_spans(
            self._two_voice_segments(), audio, start=0.0, end=20.0)
        self.assertEqual(spans, [])
        # Half the words loud: the cap still holds at 20% of 17 words.
        audio2 = self._two_voice_audio()
        for i in range(0, 17, 2):
            s = int(i * 16000)
            audio2[s:s + 16000] *= 3.0
        spans2 = muse_worker._emphasis_word_spans(
            self._two_voice_segments(), audio2, start=0.0, end=20.0)
        self.assertLessEqual(len(spans2), 3)
        self.assertGreater(len(spans2), 0)

    # -- dynamic headlines --------------------------------------------
    def test_dynamic_headlines_two_spans(self):
        spans = muse_worker.derive_dynamic_headlines(
            {"start": 0.0, "end": 20.0}, self._two_voice_segments(), {})
        self.assertIsNotNone(spans)
        self.assertEqual(len(spans), 2)
        self.assertNotEqual(spans[0]["text"], spans[1]["text"])
        self.assertAlmostEqual(spans[0]["start"], 0.0)
        self.assertAlmostEqual(spans[1]["end"], 20.0)

    def test_dynamic_headlines_campaign_ost_stays_single(self):
        spans = muse_worker.derive_dynamic_headlines(
            {"start": 0.0, "end": 20.0}, self._two_voice_segments(),
            {"campaign_ost": "BUY NOW", "campaign_ost_required": True})
        self.assertIsNone(spans)

    def test_dynamic_headlines_short_clip_none(self):
        spans = muse_worker.derive_dynamic_headlines(
            {"start": 0.0, "end": 6.0}, self._two_voice_segments(), {})
        self.assertIsNone(spans)

    # -- headline ASS (spans + scroll-stopper) -------------------------
    def test_headline_ass_spans_and_stopper(self):
        segments = self._two_voice_segments()
        spans = muse_worker.derive_dynamic_headlines(
            {"start": 0.0, "end": 20.0}, segments, {})
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "h.ass"
            ok = muse_worker.write_headline_ass(
                "SINGLE", 20.0, p, 1080, 1920,
                headline_spans=spans, scroll_stopper=spans[0]["text"],
                keyword_popups=[{"start": 0.5, "end": 1.5, "word": "ZEBRA"},
                                {"start": 5.0, "end": 6.0, "word": "VIEW"}])
            self.assertTrue(ok)
            txt = p.read_text()
            self.assertIn("Style: ScrollStopper", txt)
            self.assertEqual(txt.count("Headline,,0,0,0,,"), 2)
            self.assertIn("ScrollStopper,,0,0,0,,", txt)
            self.assertNotIn("ZEBRA", txt)  # first-second pop-up dropped
            self.assertIn("VIEW", txt)
            # The stopper owns the first second: the first headline
            # starts at 1.0s, never echoing the stopper's line.
            self.assertIn("Dialogue: 0,0:00:01.00,0:00:08.00,Headline,,", txt)

    def test_headline_ass_single_headline_waits_for_stopper(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "h.ass"
            muse_worker.write_headline_ass("SINGLE", 20.0, p, 1080, 1920,
                                           scroll_stopper="SINGLE")
            txt = p.read_text()
            self.assertIn("Dialogue: 0,0:00:01.00,0:00:04.00,Headline,,", txt)
            # Without a stopper the single headline starts at 0.
            p2 = Path(tmp) / "h2.ass"
            muse_worker.write_headline_ass("SINGLE", 20.0, p2, 1080, 1920)
            self.assertIn("Dialogue: 0,0:00:00.00,0:00:04.00,Headline,,",
                          p2.read_text())

    def test_headline_ass_without_spans_has_no_stopper(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "h.ass"
            muse_worker.write_headline_ass("SINGLE", 20.0, p, 1080, 1920)
            self.assertNotIn("ScrollStopper", p.read_text())

    # -- caption ASS (face / speaker / emphasis) -----------------------
    def _clip_ass_kwargs(self):
        return dict(
            face_boxes=[(0.0, (0.5, 0.85, 0.26, 0.26)),
                        (4.0, (0.5, 0.85, 0.26, 0.26)),
                        (8.0, None), (12.0, None)],
            speaker_spans=[(0.0, 8.0, 0), (9.0, 18.0, 1)],
            emphasis_spans=[(16.5, 17.5)],
            source_w=1080, source_h=1920)

    def test_clip_ass_speaker_colours_and_face_move(self):
        with tempfile.TemporaryDirectory() as tmp:
            stats = {}
            p = Path(tmp) / "c.ass"
            ok = muse_worker.write_clip_ass(
                self._two_voice_segments(), 0.0, 20.0, "punchy", p,
                None, 1080, 1920, "blur_fill",
                stats=stats, **self._clip_ass_kwargs())
            self.assertTrue(ok)
            txt = p.read_text()
            self.assertIn("00FFFF00", txt)  # voice 1 = cyan
            self.assertIn("\\an8", txt)  # moved to the top
            self.assertEqual(stats["speaker_coloured_words"], 5)
            self.assertEqual(stats["face_aware_moved"], 1)
            self.assertEqual(stats["emotion_emphasised"], 1)

    def test_clip_ass_byte_identical_without_spans(self):
        with tempfile.TemporaryDirectory() as tmp:
            p1, p2 = Path(tmp) / "a.ass", Path(tmp) / "b.ass"
            muse_worker.write_clip_ass(
                self._two_voice_segments(), 0.0, 20.0, "punchy", p1,
                None, 1080, 1920, "blur_fill")
            muse_worker.write_clip_ass(
                self._two_voice_segments(), 0.0, 20.0, "punchy", p2,
                None, 1080, 1920, "blur_fill",
                face_boxes=[], speaker_spans=[], emphasis_spans=[],
                stats={})
            self.assertEqual(p1.read_bytes(), p2.read_bytes())

    def test_clip_ass_gradient_skips_speaker_colours(self):
        with tempfile.TemporaryDirectory() as tmp:
            stats = {}
            p = Path(tmp) / "g.ass"
            muse_worker.write_clip_ass(
                self._two_voice_segments(), 0.0, 20.0, "gradient", p,
                None, 1080, 1920, "blur_fill",
                stats=stats, **self._clip_ass_kwargs())
            self.assertEqual(stats["speaker_coloured_words"], 0)
            self.assertEqual(stats["emotion_emphasised"], 1)

    # -- render_clip integration ---------------------------------------
    def test_render_clip_batch16_stats(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_two_voice_clip(src)
            info = muse_worker.probe_summary(src)
            segments = self._two_voice_segments()
            clip = {"start": 0.0, "end": 20.0}
            muse_worker._analyse_caption_intelligence(
                segments, self._two_voice_audio(), [clip])
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=20, clip_count=1,
                                 layout="blur_fill", captions_enabled=True,
                                 on_screen_text=True, auto_zoom=False,
                                 silence_removal=False, filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            self.assertTrue(out.exists())
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["speaker_count"], 2)
            self.assertGreater(stats["speaker_coloured_words"], 0)
            self.assertGreaterEqual(stats["dynamic_headlines"], 2)
            self.assertTrue(stats["scroll_stopper"])
            # The headline bar follows the text: it starts at 1.0s
            # (the stopper owns the first second alone) and runs the
            # full 20s clip (the dynamic spans), not just the first 4s.
            self.assertIn("between(t,1.000,20.000)",
                          stats["filter_complex"])
            validated = muse_worker.validate_clip(
                out, {"settings": settings}, info)
            self.assertAlmostEqual(validated["duration"], 20.0, delta=0.5)




class Batch17QualityTests(unittest.TestCase):
    """Batch 17 (2026-11-28): Quality — stabilization, denoise +
    voice cleanup, speed ramps. All measured signal, never guessed:
    the tests pin the measurement, the filter chain a real render
    builds, and the output duration — never a claim about quality."""

    def _make_clip(self, path, duration=10, freq=440):
        """A real MP4: green frames + a sine tone (no silence gaps)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c=green:s=640x360:d={duration}:r=30",
               "-f", "lavfi", "-i", f"sine=frequency={freq}:duration={duration}",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    def _seg(self, start, end, text):
        words = text.split()
        span = (end - start) / max(1, len(words))
        ws = [{"start": start + i * span, "end": start + (i + 1) * span,
               "word": w} for i, w in enumerate(words)]
        return {"start": start, "end": end, "text": text, "words": ws}

    def _two_voice_segments(self):
        return [self._seg(0.0, 8.0, "We climbed the tower in the morning light."),
                self._seg(9.0, 18.0, "The view from the top was absolutely insane today.")]

    def _make_two_voice_clip(self, path, duration=20):
        """A real MP4: green frames + 120 Hz tone for 8s, then 240 Hz."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c=green:s=640x360:d={duration}:r=30",
               "-f", "lavfi", "-i", "sine=frequency=120:duration=8",
               "-f", "lavfi", "-i", "sine=frequency=240:duration=12",
               "-filter_complex", "[1:a][2:a]concat=n=2:v=0:a=1[a]",
               "-map", "0:v", "-map", "[a]",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               str(path)]
        subprocess.run(cmd, check=True, timeout=120)

    def _make_noisy_clip(self, path, duration=10, size="1280x720"):
        """A real MP4 at the given size with heavy sensor-style noise
        (noise score ~15, well above the strong-denoise threshold).
        The noise is made BLOCKY on purpose: measure_clip_noise
        downsamples frames to 160px wide first, so per-pixel noise
        averages away (alls=25 at full res scored 1.4). Noise drawn
        at 160x90 and neighbour-upscaled survives the downsample."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c=green:s=160x90:d={duration}:r=30",
               "-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}",
               "-filter_complex",
               "[0:v]noise=alls=40:allf=t,"
               f"scale={size}:flags=neighbor[v]",
               "-map", "[v]", "-map", "1:a",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    # -- stabilization -------------------------------------------
    def test_stabilization_method_detects_vidstab(self):
        # This ffmpeg (8.1.2) ships vidstab — the two-pass path is
        # the one a real render takes. If a future ffmpeg drops it,
        # this test fails loudly instead of silently degrading.
        self.assertEqual(muse_worker.stabilization_method(), "vidstab")

    def test_render_clip_vidstab_in_chain_when_on(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_clip(src, duration=10)
            info = muse_worker.probe_summary(src)
            clip = {"start": 0.0, "end": 10.0}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=10, clip_count=1,
                                 layout="center_crop", captions_enabled=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, [], out, info, tmp)
            self.assertTrue(out.exists())
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["stabilization"], "vidstab")
            self.assertIn("vidstabtransform", stats["filter_complex"])
            # The transforms file was only needed for this render.
            self.assertEqual(list(tmp.glob("*.trf")), [])

    def test_render_clip_no_stabilization_when_off(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_clip(src, duration=10)
            info = muse_worker.probe_summary(src)
            clip = {"start": 0.0, "end": 10.0}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=10, clip_count=1,
                                 layout="center_crop", captions_enabled=False,
                                 stabilization=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, [], out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertIsNone(stats["stabilization"])
            self.assertNotIn("vidstabtransform", stats["filter_complex"])
            self.assertNotIn("deshake", stats["filter_complex"])

    # -- noise measurement ----------------------------------------
    def test_measure_noise_score_clean_vs_noisy(self):
        import numpy as np
        rng = np.random.default_rng(0)
        clean = np.full((90, 160), 128.0)
        noisy = np.clip(clean + rng.normal(0, 8, clean.shape), 0, 255)
        gradient = np.tile(np.arange(160, dtype=float), (90, 1))
        clean_score = muse_worker.measure_noise_score(clean)
        noisy_score = muse_worker.measure_noise_score(noisy)
        gradient_score = muse_worker.measure_noise_score(gradient)
        # A flat clean frame scores ~0, a noised one ~7.4, and busy
        # content without noise stays low — the metric measures
        # noise, not detail. The threshold sits between clean and
        # noisy, so the decision flips on noise alone.
        self.assertLess(clean_score, 1.0)
        self.assertGreater(noisy_score,
                           muse_worker.NOISE_SCORE_THRESHOLD)
        self.assertLess(gradient_score,
                        muse_worker.NOISE_SCORE_THRESHOLD)
        self.assertLess(clean_score, muse_worker.NOISE_SCORE_THRESHOLD)

    def test_measure_clip_noise_job21_source_is_noisy(self):
        src = Path("/home/hatch/workspace/clipper-job21/job21-source.mp4")
        with tempfile.TemporaryDirectory() as tmp:
            score = muse_worker.measure_clip_noise(src, 0, 20, Path(tmp))
        self.assertIsNotNone(score)
        # Calibrated 2026-11-28: the 360p source scores 7.57 here
        # (13.43 at 400-420s), a clean rendered clip 3.28.
        self.assertGreaterEqual(score, muse_worker.NOISE_SCORE_THRESHOLD)

    def test_render_clip_strong_denoise_skipped_on_noisy_360p_source(self):
        # The 360p job21 source IS noisy (score ~7.6 > threshold) but
        # strong hqdn3d would smear the 2x upscale, so the gate keeps
        # the light pass and says so honestly — never "strong", never
        # "measured clean".
        src = Path("/home/hatch/workspace/clipper-job21/job21-source.mp4")
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            info = muse_worker.probe_summary(src)
            clip = {"start": 0.0, "end": 20.0}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=20, clip_count=1,
                                 layout="center_crop", captions_enabled=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, [], out, info, tmp)
            self.assertTrue(out.exists())
            stats = clip["_batch1_stats"]
            self.assertTrue(
                (stats["denoise_video"] or "").startswith("light"),
                stats["denoise_video"])
            self.assertIn("strong skipped", stats["denoise_video"])
            self.assertIn(
                f"hqdn3d={muse_worker.DENOISE_LIGHT_PARAMS}",
                stats["filter_complex"])
            self.assertGreaterEqual(
                stats["denoise_score"], muse_worker.NOISE_SCORE_THRESHOLD)

    def test_render_clip_strong_denoise_on_noisy_720p_source(self):
        # Same noise, but a 720p source: the strong pass is allowed.
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_noisy_clip(src, duration=10, size="1280x720")
            info = muse_worker.probe_summary(src)
            clip = {"start": 0.0, "end": 10.0}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=10, clip_count=1,
                                 layout="center_crop", captions_enabled=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, [], out, info, tmp)
            self.assertTrue(out.exists())
            stats = clip["_batch1_stats"]
            self.assertTrue(
                (stats["denoise_video"] or "").startswith("strong"),
                stats["denoise_video"])
            self.assertIn(
                f"hqdn3d={muse_worker.DENOISE_STRONG_PARAMS}",
                stats["filter_complex"])
            self.assertGreaterEqual(
                stats["denoise_score"], muse_worker.NOISE_SCORE_THRESHOLD)

    def test_render_clip_light_denoise_on_clean_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_clip(src, duration=10)
            info = muse_worker.probe_summary(src)
            clip = {"start": 0.0, "end": 10.0}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=10, clip_count=1,
                                 layout="center_crop", captions_enabled=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, [], out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertTrue(
                (stats["denoise_video"] or "").startswith("light"),
                stats["denoise_video"])
            self.assertIn(
                f"hqdn3d={muse_worker.DENOISE_LIGHT_PARAMS}",
                stats["filter_complex"])
            self.assertLess(stats["denoise_score"],
                            muse_worker.NOISE_SCORE_THRESHOLD)

    def test_render_clip_light_denoise_when_off(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_clip(src, duration=10)
            info = muse_worker.probe_summary(src)
            clip = {"start": 0.0, "end": 10.0}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=10, clip_count=1,
                                 layout="center_crop", captions_enabled=False,
                                 denoise_cleanup=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, [], out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["denoise_video"], "light (feature off)")
            self.assertIn(
                f"hqdn3d={muse_worker.DENOISE_LIGHT_PARAMS}",
                stats["filter_complex"])

    # -- voice cleanup --------------------------------------------
    def test_speech_rms_drop_measures_loss(self):
        import numpy as np
        rate = 16000
        t = np.arange(0, 2 * rate) / rate
        before = (0.5 * np.sin(2 * np.pi * 220 * t)).astype(np.float64)
        after = (0.25 * np.sin(2 * np.pi * 220 * t)).astype(np.float64)
        drop = muse_worker._speech_rms_drop(before, after, [(0.0, 2.0)])
        # Halving the amplitude is -6.02 dB.
        self.assertAlmostEqual(drop, 6.02, delta=0.05)
        self.assertAlmostEqual(
            muse_worker._speech_rms_drop(before, before, [(0.0, 2.0)]),
            0.0, delta=0.01)
        # Silence is not speech: no measurable speech, no drop.
        self.assertEqual(
            muse_worker._speech_rms_drop(np.zeros(2 * rate), after,
                                         [(0.0, 2.0)]), 0.0)

    def test_voice_cleanup_decision_applies_on_speech(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_two_voice_clip(src)
            decision = muse_worker._voice_cleanup_decision(
                src, 0.0, 20.0, self._two_voice_segments(), tmp)
            self.assertTrue(decision["apply"], decision)
            self.assertTrue(
                (decision["afftdn"] or "").startswith("afftdn=nr=10"),
                decision["afftdn"])
            self.assertTrue(decision["reason"].startswith("afftdn applied"))

    def test_voice_cleanup_decision_skips_silent_clip(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_clip(src, duration=10)
            decision = muse_worker._voice_cleanup_decision(
                src, 0.0, 10.0, [], tmp)
            self.assertFalse(decision["apply"])
            self.assertEqual(decision["reason"], "no speech in clip")

    def test_render_clip_voice_cleanup_in_chain(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_two_voice_clip(src)
            info = muse_worker.probe_summary(src)
            segments = self._two_voice_segments()
            clip = {"start": 0.0, "end": 20.0}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=20, clip_count=1,
                                 layout="blur_fill", captions_enabled=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertIn("afftdn=nr=10", stats["filter_complex"])
            self.assertTrue(
                (stats["voice_cleanup"] or "").startswith("afftdn applied"),
                stats["voice_cleanup"])

    def test_render_clip_no_voice_cleanup_when_off(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_two_voice_clip(src)
            info = muse_worker.probe_summary(src)
            segments = self._two_voice_segments()
            clip = {"start": 0.0, "end": 20.0}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=20, clip_count=1,
                                 layout="blur_fill", captions_enabled=False,
                                 denoise_cleanup=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertNotIn("afftdn", stats["filter_complex"])

    # -- speed ramps ------------------------------------------------
    def test_plan_speed_ramps_math(self):
        plan = muse_worker.plan_speed_ramps(20.0, [5.0, 15.0])
        # Two slow zones, contiguous coverage of [0, 20], output
        # exactly 20s: the compensation speed pays for the slow
        # time — (20-5)/(20-9.333) = 1.40625.
        slows = [s for _a, _b, s in plan
                 if s == muse_worker.SPEED_RAMP_SLOW]
        self.assertEqual(len(slows), 2)
        self.assertAlmostEqual(plan[0][0], 0.0)
        self.assertAlmostEqual(plan[-1][1], 20.0)
        for (_a, _b, _s), (c, _d, _e) in zip(plan, plan[1:]):
            self.assertAlmostEqual(_b, c)
        total_out = sum((b - a) / s for a, b, s in plan)
        self.assertAlmostEqual(total_out, 20.0, delta=0.01)
        comp = max(s for _a, _b, s in plan)
        self.assertAlmostEqual(comp, 1.40625, delta=0.01)

    def test_plan_speed_ramps_single_moment(self):
        plan = muse_worker.plan_speed_ramps(10.0, [5.0])
        slows = [s for _a, _b, s in plan
                 if s == muse_worker.SPEED_RAMP_SLOW]
        self.assertEqual(len(slows), 1)
        total_out = sum((b - a) / s for a, b, s in plan)
        self.assertAlmostEqual(total_out, 10.0, delta=0.01)

    def test_plan_speed_ramps_too_short_clip(self):
        self.assertEqual(muse_worker.plan_speed_ramps(4.0, [2.0]), [])
        self.assertEqual(muse_worker.plan_speed_ramps(20.0, []), [])

    def test_plan_speed_ramps_overlapping_centres_fall_back(self):
        # Centres 0.5s apart would overlap their slow zones — the
        # planner falls back to a single ramp rather than building
        # an overlapping (invalid) plan.
        plan = muse_worker.plan_speed_ramps(20.0, [5.0, 5.5])
        slows = [s for _a, _b, s in plan
                 if s == muse_worker.SPEED_RAMP_SLOW]
        self.assertEqual(len(slows), 1)
        total_out = sum((b - a) / s for a, b, s in plan)
        self.assertAlmostEqual(total_out, 20.0, delta=0.01)

    def test_plan_speed_ramps_edge_centres_dropped(self):
        # A centre needs its whole zone (slow + ramps) inside the
        # clip — 0.5s and 19.8s of a 20s clip cannot hold one.
        self.assertEqual(muse_worker.plan_speed_ramps(20.0, [0.5, 19.8]),
                         [])
        plan = muse_worker.plan_speed_ramps(20.0, [1.5, 18.5])
        slows = [s for _a, _b, s in plan
                 if s == muse_worker.SPEED_RAMP_SLOW]
        self.assertEqual(len(slows), 2)

    def test_speed_ramp_centres_from_energy(self):
        energy = [0.1] * 20
        energy[7] = 0.9   # loudest second inside the first moment
        energy[16] = 0.7  # loudest second inside the second moment
        centres = muse_worker.speed_ramp_centres(
            energy, 0.0, 20.0, [(5.0, 9.0), (14.0, 18.0)])
        self.assertEqual(centres, [7.5, 16.5])
        self.assertEqual(muse_worker.speed_ramp_centres([], 0.0, 20.0,
                                                        [(5.0, 9.0)]), [])

    def test_remap_time_through_cuts(self):
        self.assertAlmostEqual(
            muse_worker._remap_time(5.0, 0.0, []), 5.0)
        cuts = [(2.0, 4.0), (8.0, 9.0)]
        # Inside a cut: the moment is gone with the silence.
        self.assertIsNone(muse_worker._remap_time(3.0, 0.0, cuts))
        # After the first cut: shifted by its length.
        self.assertAlmostEqual(
            muse_worker._remap_time(6.0, 0.0, cuts), 4.0)
        # After both cuts: shifted by both lengths.
        self.assertAlmostEqual(
            muse_worker._remap_time(12.0, 0.0, cuts), 9.0)

    def test_render_clip_speed_ramps_duration_kept(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_two_voice_clip(src)
            info = muse_worker.probe_summary(src)
            # Speech only at the edges (0-2s, 18-20s): the ramp centres
            # 5.0/15.0 sit in speech-free stretches, so the speech
            # guard lets them through and the ramps fire.
            segments = [self._seg(0.0, 2.0, "We begin here now."),
                        self._seg(18.0, 20.0, "And we end here.")]
            clip = {"start": 0.0, "end": 20.0,
                    "_speed_ramp_centres": [5.0, 15.0]}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=20, clip_count=1,
                                 layout="blur_fill", captions_enabled=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            self.assertTrue(out.exists())
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["speed_ramps"], 2)
            # Only the centres the plan actually used are recorded —
            # a dropped centre must never be listed in the note.
            self.assertEqual(stats["speed_ramp_centres"], [5.0, 15.0])
            self.assertIn("setpts=(PTS-STARTPTS)*2", stats["filter_complex"])
            self.assertIn("atempo=0.5", stats["filter_complex"])
            self.assertAlmostEqual(stats["speed_ramp_comp"], 1.40625,
                                   delta=0.01)
            validated = muse_worker.validate_clip(
                out, {"settings": settings}, info)
            # The duration promise holds: exactly 20s, ramps included.
            self.assertAlmostEqual(validated["duration"], 20.0, delta=0.5)

    def test_render_clip_no_ramps_when_off(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_two_voice_clip(src)
            info = muse_worker.probe_summary(src)
            segments = self._two_voice_segments()
            clip = {"start": 0.0, "end": 20.0,
                    "_speed_ramp_centres": [5.0, 15.0]}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=20, clip_count=1,
                                 layout="blur_fill", captions_enabled=False,
                                 speed_ramps=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["speed_ramps"], 0)
            self.assertNotIn("atempo=0.5", stats["filter_complex"])
            self.assertNotIn("setpts=(PTS-STARTPTS)*2",
                             stats["filter_complex"])

    # -- speech-aware speed ramps ----------------------------------
    def test_speech_intervals_from_word_timings(self):
        segments = [self._seg(0.0, 4.0, "One two three four."),
                    self._seg(10.0, 14.0, "Five six seven eight.")]
        # Words 1s apart merge into one phrase interval each.
        self.assertEqual(
            muse_worker.speech_intervals(segments, 0.0, 20.0),
            [(0.0, 4.0), (10.0, 14.0)])
        # Clipped to the requested window.
        self.assertEqual(
            muse_worker.speech_intervals(segments, 2.0, 12.0),
            [(2.0, 4.0), (10.0, 12.0)])
        self.assertEqual(muse_worker.speech_intervals([], 0.0, 20.0), [])

    def test_speech_intervals_fall_back_to_segment_spans(self):
        # Segments without word timings still mean someone spoke.
        segments = [{"start": 3.0, "end": 6.0, "text": "Hello there.",
                     "words": []},
                    {"start": 6.2, "end": 9.0, "text": "And more.",
                     "words": []}]
        # 0.2s apart: merged into one stretch.
        self.assertEqual(
            muse_worker.speech_intervals(segments, 0.0, 20.0),
            [(3.0, 9.0)])

    def test_speed_ramp_centres_drop_speech_overlapping(self):
        energy = [0.1] * 20
        energy[7] = 0.9
        energy[16] = 0.7
        moments = [(5.0, 9.0), (14.0, 18.0)]
        # Speech covers the first centre's whole slow zone (7.5 ±
        # 1.25s) but ends before the second centre's zone.
        speech = [(0.0, 9.0)]
        centres = muse_worker.speed_ramp_centres(
            energy, 0.0, 20.0, moments, speech)
        self.assertEqual(centres, [16.5])
        # Speech over both centres: no ramp at all.
        centres = muse_worker.speed_ramp_centres(
            energy, 0.0, 20.0, moments, [(0.0, 20.0)])
        self.assertEqual(centres, [])
        # No speech info: the old behaviour stands.
        centres = muse_worker.speed_ramp_centres(energy, 0.0, 20.0, moments)
        self.assertEqual(centres, [7.5, 16.5])
        # A centre whose zone only touches the ramp-in edge of the
        # speech is still dropped (the 0.75x ramps drag the voice too).
        centres = muse_worker.speed_ramp_centres(
            energy, 0.0, 20.0, moments, [(8.6, 9.5)])
        self.assertEqual(centres, [16.5])

    def test_speed_ramp_video_filters_force_fps_30(self):
        chains, label = muse_worker.speed_ramp_video_filters(
            [(0.0, 2.0, 1.0), (2.0, 4.0, 0.5), (4.0, 6.0, 1.0)], "[v]")
        self.assertEqual(label, "[vramp]")
        joined = " ".join(chains)
        self.assertIn("fps=30", joined)
        self.assertIn("concat=n=3:v=1:a=0", joined)

    def test_render_clip_no_ramps_over_speech(self):
        # The render-time guard: centres stashed over speech (the
        # exact Job 25 shape — loudest moments are the vocals) are
        # dropped even when they reach render_clip.
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_two_voice_clip(src)
            info = muse_worker.probe_summary(src)
            segments = self._two_voice_segments()
            clip = {"start": 0.0, "end": 20.0,
                    "_speed_ramp_centres": [5.0, 15.0]}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=20, clip_count=1,
                                 layout="blur_fill", captions_enabled=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            self.assertTrue(out.exists())
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["speed_ramps"], 0)
            self.assertEqual(stats["speed_ramp_centres"], [])
            self.assertNotIn("atempo=0.5", stats["filter_complex"])
            self.assertNotIn("setpts=(PTS-STARTPTS)*2",
                             stats["filter_complex"])
            validated = muse_worker.validate_clip(
                out, {"settings": settings}, info)
            self.assertAlmostEqual(validated["duration"], 20.0, delta=0.5)

    def test_render_clip_ramped_output_is_30fps(self):
        # A ramped render must come back as CFR 30: before the fix
        # the setpts-stretched concat reported avg_frame_rate ~24.
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_two_voice_clip(src)
            info = muse_worker.probe_summary(src)
            segments = [self._seg(0.0, 2.0, "We begin here now."),
                        self._seg(18.0, 20.0, "And we end here.")]
            clip = {"start": 0.0, "end": 20.0,
                    "_speed_ramp_centres": [5.0, 15.0]}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=20, clip_count=1,
                                 layout="blur_fill", captions_enabled=False,
                                 auto_zoom=False, silence_removal=False,
                                 filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            self.assertTrue(out.exists())
            stats = clip["_batch1_stats"]
            self.assertEqual(stats["speed_ramps"], 2)
            out_info = muse_worker.probe_summary(out)
            self.assertAlmostEqual(out_info["fps"], 30.0, delta=0.5)


class Batch18WorkflowTests(unittest.TestCase):
    """Batch 18 (2026-11-28): Workflow — Manual window picker,
    Series / Parts, Posting calendar / queue (the queue is a
    Laravel feature; its tests live in Batch18Test.php). The
    worker side pins the exact-window promise: a picked window
    renders exactly as given — no cleaning, no beat snap, no
    loop matching, validated against its own length."""

    def _seg(self, start, end, text):
        words = text.split()
        span = (end - start) / max(1, len(words))
        ws = [{"start": start + i * span, "end": start + (i + 1) * span,
               "word": w} for i, w in enumerate(words)]
        return {"start": start, "end": end, "text": text, "words": ws}

    def _make_gap_clip(self, path, duration=12):
        """A real MP4: green frames + tone 0–5s, digital silence
        5–7s, tone 7–12s. The 2s silence is a cleaning cut for a
        normal clip — the exact-window test's distinguishing mark."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c=green:s=640x360:d={duration}:r=30",
               "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
               "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo:d=2",
               "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
               "-filter_complex", "[1:a][2:a][3:a]concat=n=3:v=0:a=1[a]",
               "-map", "0:v", "-map", "[a]",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    # -- parsing ---------------------------------------------------

    def test_manual_windows_parsed_in_order(self):
        settings = {"manual_windows": [
            {"start": 30, "end": 45}, {"start": 2, "end": 12}]}
        self.assertEqual(muse_worker.manual_windows(settings),
                         [(30.0, 45.0), (2.0, 12.0)])
        self.assertEqual(muse_worker.manual_windows({}), [])
        self.assertEqual(muse_worker.manual_windows({"manual_windows": None}), [])

    def test_manual_windows_skips_malformed_entries(self):
        settings = {"manual_windows": [
            {"start": 5, "end": 10}, "nope", {"start": 20}, {"end": 30}]}
        self.assertEqual(muse_worker.manual_windows(settings), [(5.0, 10.0)])

    def test_series_plan_parsing(self):
        self.assertEqual(
            muse_worker.series_plan({"series_parts": 3, "series_title": "My Series"}),
            (3, "My Series"))
        self.assertEqual(muse_worker.series_plan({"series_parts": 3}), (3, None))
        self.assertIsNone(muse_worker.series_plan({}))
        self.assertIsNone(muse_worker.series_plan({"series_parts": 1}))
        self.assertIsNone(muse_worker.series_plan({"series_parts": 11}))

    def test_fmt_mmss(self):
        self.assertEqual(muse_worker._fmt_mmss(5), "0:05")
        self.assertEqual(muse_worker._fmt_mmss(70), "1:10")
        self.assertEqual(muse_worker._fmt_mmss(125.6), "2:06")

    def test_series_clip_title(self):
        self.assertEqual(
            muse_worker._series_clip_title((3, "My Series"), 1, "9:16", 1),
            "My Series — Part 1 of 3")
        self.assertEqual(
            muse_worker._series_clip_title((3, None), 2, "9:16", 1),
            "Part 2 of 3")
        self.assertEqual(
            muse_worker._series_clip_title((3, None), 2, "16:9", 2),
            "Part 2 of 3 (16:9)")

    # -- clip building ----------------------------------------------

    def test_manual_clips_exact_bounds_and_no_score(self):
        segments = [self._seg(0.0, 12.0, "Hello world this is a test clip here")]
        clips = muse_worker.build_manual_clips(
            [(30.0, 45.0), (2.0, 12.0)], segments, 120.0)
        self.assertEqual(len(clips), 2)
        # Order given, not sorted — the worker renders as picked.
        self.assertEqual((clips[0]["start"], clips[0]["end"]), (30.0, 45.0))
        self.assertEqual((clips[1]["start"], clips[1]["end"]), (2.0, 12.0))
        self.assertEqual(clips[1]["duration"], 10.0)
        for c in clips:
            self.assertIsNone(c["score"])
            self.assertIn("manual_window", c["signals"])
            self.assertTrue(c["_exact_window"])
        # The second window's text comes from its own transcript.
        self.assertIn("Hello world", clips[1]["text"])

    def test_manual_clips_out_of_range_raise(self):
        segments = [self._seg(0.0, 12.0, "Hello world")]
        with self.assertRaises(RuntimeError):
            muse_worker.build_manual_clips([(100.0, 120.0)], segments, 60.0)
        with self.assertRaises(RuntimeError):
            muse_worker.build_manual_clips([(10.0, 5.0)], segments, 60.0)

    def test_series_split_boundaries(self):
        segments = [self._seg(0.0, 90.0, "One long story told in three parts here")]
        clips = muse_worker.build_series_clips(90.0, 3, segments)
        self.assertEqual(len(clips), 3)
        self.assertEqual([(c["start"], c["end"]) for c in clips],
                         [(0.0, 30.0), (30.0, 60.0), (60.0, 90.0)])
        self.assertEqual([c["reason"] for c in clips],
                         ["Part 1 of 3 — sequential series split.",
                          "Part 2 of 3 — sequential series split.",
                          "Part 3 of 3 — sequential series split."])
        for c in clips:
            self.assertIsNone(c["score"])
            self.assertIn("series_part", c["signals"])
            self.assertTrue(c["_exact_window"])
        # No overlap, no gap, in order.
        for a, b in zip(clips, clips[1:]):
            self.assertEqual(a["end"], b["start"])

    def test_series_last_part_ends_exactly_at_source(self):
        # 100s / 3 parts: rounding must not drift the last end.
        clips = muse_worker.build_series_clips(100.0, 3, [])
        self.assertEqual(clips[-1]["end"], 100.0)
        self.assertAlmostEqual(clips[0]["duration"], 100.0 / 3, places=2)

    def test_series_too_short_raises(self):
        with self.assertRaises(RuntimeError):
            muse_worker.build_series_clips(2.0, 3, [])

    # -- render integration ------------------------------------------

    def test_exact_window_render_keeps_silence(self):
        """The 2s silence inside the window is a cleaning cut for a
        normal clip — an exact window must keep it (12s out)."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_gap_clip(src)
            info = muse_worker.probe_summary(src)
            segments = [self._seg(0.0, 12.0,
                                  "Tone then silence then tone again here")]
            clip = {"start": 0.0, "end": 12.0, "_exact_window": True}
            out = tmp / "clip.mp4"
            settings = _settings(duration_mode="minimum", duration_seconds=10,
                                 clip_count=1, layout="center_crop",
                                 captions_enabled=False, auto_zoom=False,
                                 silence_removal=True, filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            self.assertTrue(out.exists())
            stats = clip["_batch1_stats"]
            self.assertEqual(stats.get("silence_trimmed", 0.0), 0.0)
            validated = muse_worker.validate_clip(
                out, {"settings": dict(settings, duration_mode="exact",
                                       duration_seconds=12.0)}, info)
            self.assertAlmostEqual(validated["duration"], 12.0, delta=0.5)

    def test_same_window_without_flag_is_cleaned(self):
        """Control for the test above: the same window, same
        settings, WITHOUT the flag is cleaned to ~10s — the flag
        is what preserves the picked bounds, not the settings."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_gap_clip(src)
            info = muse_worker.probe_summary(src)
            segments = [self._seg(0.0, 12.0,
                                  "Tone then silence then tone again here")]
            clip = {"start": 0.0, "end": 12.0}
            out = tmp / "clip.mp4"
            settings = _settings(duration_mode="minimum", duration_seconds=10,
                                 clip_count=1, layout="center_crop",
                                 captions_enabled=False, auto_zoom=False,
                                 silence_removal=True, filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            stats = clip["_batch1_stats"]
            self.assertGreater(stats.get("silence_trimmed", 0.0), 1.0)
            validated = muse_worker.validate_clip(out, {"settings": settings}, info)
            self.assertAlmostEqual(validated["duration"], 10.0, delta=0.5)

    def test_validate_clip_exact_window_expectation(self):
        """A 12s picked window fails the job's exact-20s validation
        but passes the per-clip expectation process_job uses."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_gap_clip(src)
            info = muse_worker.probe_summary(src)
            segments = [self._seg(0.0, 12.0, "Tone then silence then tone")]
            clip = {"start": 0.0, "end": 12.0, "_exact_window": True}
            out = tmp / "clip.mp4"
            settings = _settings(duration_mode="exact", duration_seconds=20,
                                 clip_count=1, layout="center_crop",
                                 captions_enabled=False, auto_zoom=False,
                                 silence_removal=False, filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            with self.assertRaises(RuntimeError):
                muse_worker.validate_clip(out, {"settings": settings}, info)
            validated = muse_worker.validate_clip(
                out, {"settings": dict(settings, duration_seconds=12.0)}, info)
            self.assertAlmostEqual(validated["duration"], 12.0, delta=0.5)

    def test_validate_clip_min_max_bounds(self):
        """A 12s rendered clip passes Min/Max 10–15s, but fails a
        15s floor (below minimum) and a 10s ceiling (above maximum)."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_gap_clip(src)
            info = muse_worker.probe_summary(src)
            segments = [self._seg(0.0, 12.0, "Tone then silence then tone")]
            clip = {"start": 0.0, "end": 12.0, "_exact_window": True}
            out = tmp / "clip.mp4"
            base = _settings(duration_mode="min_max", duration_seconds=12,
                             duration_min_seconds=10, duration_max_seconds=15,
                             clip_count=1, layout="center_crop",
                             captions_enabled=False, auto_zoom=False,
                             silence_removal=False, filler_removal=False)
            muse_worker.render_clip(src, clip, base, segments,
                                    out, info, tmp)
            validated = muse_worker.validate_clip(out, {"settings": base}, info)
            self.assertAlmostEqual(validated["duration"], 12.0, delta=0.5)
            with self.assertRaises(RuntimeError):
                muse_worker.validate_clip(
                    out, {"settings": dict(base, duration_min_seconds=15)}, info)
            with self.assertRaises(RuntimeError):
                muse_worker.validate_clip(
                    out, {"settings": dict(base, duration_max_seconds=10)}, info)

    def _run_process_job_note(self, job, api):
        """process_job with every heavy step stubbed (same shape as
        BrandAssetsTests._run_process_job): the fake render copies a
        real clip so the upload really runs and the Ready note is
        recorded on the FakeApi. Used only to pin the note text."""
        segments = [self._seg(10.0, 30.0, "One good story here now.")]
        energy = [0.05] * 200
        real_probe = muse_worker.probe_summary

        def fake_probe(path):
            if str(path) == "/tmp/fake-source.mp4":
                return {"duration": 200.0, "width": 576, "height": 1280,
                        "video_codec": "h264", "fps": 30.0,
                        "has_audio": True}
            return real_probe(path)

        def fake_extract_audio(source, wav_path):
            Path(wav_path).write_bytes(b"\x00" * (44 + 200 * 32000))

        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            fixture = tmp / "fixture.mp4"
            self._make_gap_clip(fixture)

            def fake_render_clip(source, clip, settings, segs, out_path,
                                 source_info, job_dir, music_bed_path=None):
                Path(out_path).write_bytes(fixture.read_bytes())

            with mock.patch.object(muse_worker, "acquire_source",
                                   return_value=(Path("/tmp/fake-source.mp4"),
                                                 "stubbed")), \
                mock.patch.object(muse_worker, "probe_summary",
                                  side_effect=fake_probe), \
                mock.patch.object(muse_worker, "extract_audio",
                                  side_effect=fake_extract_audio), \
                mock.patch.object(muse_worker, "transcribe",
                                  return_value=segments), \
                mock.patch.object(muse_worker, "wav_rms_profile",
                                  return_value=energy), \
                mock.patch.object(muse_worker, "face_profile",
                                  return_value=[]), \
                mock.patch.object(muse_worker, "render_clip",
                                  side_effect=fake_render_clip), \
                mock.patch.object(muse_worker, "validate_clip",
                                  return_value={"duration": 20.0, "width": 1080,
                                                "height": 1920,
                                                "size_bytes": 1234}), \
                mock.patch.object(muse_worker, "extract_thumbnail",
                                  return_value=None):
                muse_worker.process_job(api, job)

    def _ready_note(self, api):
        ready = [s for s in api.statuses if s["status"] == "Ready"]
        self.assertEqual(len(ready), 1)
        return ready[0].get("note") or ""

    def test_process_job_series_note_leads_with_series_line(self):
        """The note is truncated at 1000 chars by set_status, and
        the enhancement lines alone can fill it — the mode line
        (what was clipped) must LEAD the note, or it is cut off
        (proof job 113's first Ready note lost its Series line
        exactly that way)."""
        job = {"id": 98, "state": "queued", "stale": False,
               "settings": _settings(clip_count=3, duration_seconds=20,
                                     series_parts=3,
                                     series_title="Test Series")}
        api = FakeApi(job)
        self._run_process_job_note(job, api)
        note = self._ready_note(api)
        self.assertTrue(
            note.startswith("Series: 3 parts — “Test Series”"),
            note[:120])

    def test_process_job_manual_note_leads_with_manual_line(self):
        job = {"id": 98, "state": "queued", "stale": False,
               "settings": _settings(
                   clip_count=2, duration_seconds=20,
                   manual_windows=[{"start": 2, "end": 12},
                                   {"start": 30, "end": 45}])}
        api = FakeApi(job)
        self._run_process_job_note(job, api)
        note = self._ready_note(api)
        self.assertTrue(
            note.startswith(
                "Manual windows: 2 picked by you (0:02–0:12, 0:30–0:45)."),
            note[:120])

    def test_upload_clip_omits_score_when_none(self):
        """Regression (2026-11-28): proof job 113 FAILED its first
        upload with HTTP 422 — a series clip's score is None on
        purpose (never scored), and str(None) sent the literal
        string "None", which the backend rejects (numeric, max 1).
        The field must be omitted, so the backend stores NULL and
        the UI shows "Not scored yet"."""
        captured = {}

        class FakeResp:
            status_code = 201
            text = "{}"

            def json(self):
                return {"clip": {"id": 7}}

        class FakeRequests:
            def request(self, method, url, headers=None, **kwargs):
                captured["data"] = kwargs.get("data")
                return FakeResp()

        api = muse_worker.JobApi("test-key")
        api._requests = FakeRequests()
        with tempfile.TemporaryDirectory() as tmp:
            clip_path = Path(tmp) / "clip_01.mp4"
            clip_path.write_bytes(b"fake mp4")
            api.upload_clip(1, clip_path,
                            {"title": "Part 1 of 3", "score": None})
            self.assertNotIn("score", captured["data"])
            self.assertEqual(captured["data"]["title"], "Part 1 of 3")
            # A real numeric score still travels as a plain string.
            api.upload_clip(1, clip_path, {"title": "Clip 1", "score": 0.82})
            self.assertEqual(captured["data"]["score"], "0.82")


class AiHookRewriteTests(unittest.TestCase):
    """AI hook rewrite (List #2 item 8, own batch after Batch 18,
    2026-11-29): Gemini rewrites the opening hook + title +
    description per clip. The tests pin the call path (prompt,
    parsing, one retry, honest fallback), the headline override in
    a real render, and the job-note lines — never a claim that the
    live Google call works (the real key is not available to this
    suite; the live call is proven by the mock-endpoint proof job).
    """

    def _seg(self, start, end, text):
        words = text.split()
        span = (end - start) / max(1, len(words))
        ws = [{"start": start + i * span, "end": start + (i + 1) * span,
               "word": w} for i, w in enumerate(words)]
        return {"start": start, "end": end, "text": text, "words": ws}

    def _make_clip(self, path, duration=10):
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c=green:s=640x360:d={duration}:r=30",
               "-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    def _gemini_payload(self, hook="Stop scrolling now",
                        title="The Big Reveal",
                        description="A short description of the clip.",
                        hashtags=None):
        data = {"hook": hook, "title": title, "description": description,
                "hashtags": hashtags if hashtags is not None else ["#viral", "#tips"]}
        return {"candidates": [{"content": {"parts": [{"text": json.dumps(data)}]}}]}

    def _segments(self):
        return [self._seg(0.0, 5.0, "Today I will show you the trick nobody tells you about."),
                self._seg(5.0, 10.0, "It takes ten seconds and it works every single time.")]

    # -- opening text ---------------------------------------------

    def test_opening_text_uses_first_six_seconds(self):
        opening, original = muse_worker._clip_opening_text(self._segments(), 0.0, 10.0)
        self.assertIn("Today I will show you", opening)
        self.assertNotIn("ten seconds", opening)
        self.assertEqual(original, "Today I will show you the trick nobody tells you about.")

    def test_opening_text_empty_when_silent(self):
        self.assertEqual(muse_worker._clip_opening_text([], 0.0, 10.0), ("", ""))
        self.assertEqual(
            muse_worker._clip_opening_text([self._seg(20.0, 25.0, "Later words.")], 0.0, 10.0),
            ("", ""))

    # -- response parsing ------------------------------------------

    def test_gemini_response_parsed(self):
        calls = []

        def fake_post(url, body, timeout):
            calls.append((url, body))
            return 200, self._gemini_payload(), None

        with mock.patch.object(muse_worker, "load_gemini_key", return_value="test-key"):
            result, error = muse_worker.gemini_rewrite_hook(
                "Today I will show you the trick.", "tiktok", 20.0, _post=fake_post)
        self.assertIsNone(error)
        self.assertEqual(result["hook"], "Stop scrolling now")
        self.assertEqual(result["title"], "The Big Reveal")
        self.assertEqual(result["description"], "A short description of the clip.")
        self.assertEqual(result["hashtags"], ["#viral", "#tips"])
        self.assertEqual(result["model"], "gemini-2.5-flash")
        # The prompt carries the opening lines and asks for JSON only.
        self.assertIn("Today I will show you the trick", calls[0][1]["contents"][0]["parts"][0]["text"])
        self.assertEqual(calls[0][1]["generationConfig"]["responseMimeType"], "application/json")
        # The key travels as a query param, never in the body.
        self.assertIn("key=test-key", calls[0][0])
        self.assertNotIn("test-key", json.dumps(calls[0][1]))

    def test_gemini_response_unusable_json(self):
        def fake_post(url, body, timeout):
            return 200, {"candidates": [{"content": {"parts": [{"text": "not json"}]}}]}, None

        with mock.patch.object(muse_worker, "load_gemini_key", return_value="test-key"):
            result, error = muse_worker.gemini_rewrite_hook("Some words.", "tiktok", 20.0, _post=fake_post)
        self.assertIsNone(result)
        self.assertEqual(error, "AI response unusable")

    def test_gemini_response_missing_fields(self):
        def fake_post(url, body, timeout):
            return 200, {"candidates": [{"content": {"parts": [{"text": json.dumps({"hook": "Only a hook"})}]}}]}, None

        with mock.patch.object(muse_worker, "load_gemini_key", return_value="test-key"):
            result, error = muse_worker.gemini_rewrite_hook("Some words.", "tiktok", 20.0, _post=fake_post)
        self.assertIsNone(result)
        self.assertEqual(error, "AI response unusable")

    def test_gemini_hashtags_cleaned(self):
        def fake_post(url, body, timeout):
            return 200, self._gemini_payload(hashtags=["viral", "#Tips", "viral", "x" * 40]), None

        with mock.patch.object(muse_worker, "load_gemini_key", return_value="test-key"):
            result, error = muse_worker.gemini_rewrite_hook("Some words.", "tiktok", 20.0, _post=fake_post)
        self.assertIsNone(error)
        self.assertEqual(result["hashtags"], ["#viral", "#Tips"])

    # -- retry / fallback ------------------------------------------

    def test_gemini_retries_once_on_503_then_succeeds(self):
        calls = {"n": 0}

        def fake_post(url, body, timeout):
            calls["n"] += 1
            if calls["n"] == 1:
                return 503, None, "HTTP 503"
            return 200, self._gemini_payload(), None

        with mock.patch.object(muse_worker, "load_gemini_key", return_value="test-key"):
            with mock.patch.object(muse_worker.time, "sleep", return_value=None):
                result, error = muse_worker.gemini_rewrite_hook("Some words.", "tiktok", 20.0, _post=fake_post)
        self.assertIsNone(error)
        self.assertEqual(result["hook"], "Stop scrolling now")
        self.assertEqual(calls["n"], 2)

    def test_gemini_gives_up_after_two_503s(self):
        calls = {"n": 0}

        def fake_post(url, body, timeout):
            calls["n"] += 1
            return 503, None, "HTTP 503"

        with mock.patch.object(muse_worker, "load_gemini_key", return_value="test-key"):
            with mock.patch.object(muse_worker.time, "sleep", return_value=None):
                result, error = muse_worker.gemini_rewrite_hook("Some words.", "tiktok", 20.0, _post=fake_post)
        self.assertIsNone(result)
        self.assertIn("503", error)
        self.assertIn("retried once", error)
        self.assertEqual(calls["n"], 2)

    def test_gemini_no_retry_on_400(self):
        calls = {"n": 0}

        def fake_post(url, body, timeout):
            calls["n"] += 1
            return 400, None, "HTTP 400"

        with mock.patch.object(muse_worker, "load_gemini_key", return_value="test-key"):
            result, error = muse_worker.gemini_rewrite_hook("Some words.", "tiktok", 20.0, _post=fake_post)
        self.assertIsNone(result)
        self.assertEqual(error, "API error 400")
        self.assertEqual(calls["n"], 1)

    def test_gemini_unreachable_retries_once_then_fails(self):
        calls = {"n": 0}

        def fake_post(url, body, timeout):
            calls["n"] += 1
            return None, None, "unreachable (URLError)"

        with mock.patch.object(muse_worker, "load_gemini_key", return_value="test-key"):
            with mock.patch.object(muse_worker.time, "sleep", return_value=None):
                result, error = muse_worker.gemini_rewrite_hook("Some words.", "tiktok", 20.0, _post=fake_post)
        self.assertIsNone(result)
        self.assertIn("unreachable", error)
        self.assertIn("retried once", error)
        self.assertEqual(calls["n"], 2)

    def test_gemini_no_key_skips_without_a_call(self):
        calls = {"n": 0}

        def fake_post(url, body, timeout):
            calls["n"] += 1
            return 200, self._gemini_payload(), None

        with mock.patch.object(muse_worker, "load_gemini_key", return_value=""):
            result, error = muse_worker.gemini_rewrite_hook("Some words.", "tiktok", 20.0, _post=fake_post)
        self.assertIsNone(result)
        self.assertEqual(error, "no API key configured")
        self.assertEqual(calls["n"], 0)

    # -- per-clip driver --------------------------------------------

    def test_rewrite_clip_hook_off_stores_no_reason(self):
        clip = {"start": 0.0, "end": 10.0}
        reason = muse_worker.rewrite_clip_hook(
            self._segments(), clip, _settings(ai_hook_rewrite=False))
        self.assertEqual(reason, "AI hook rewrite off")
        self.assertNotIn("_ai_rewrite", clip)
        self.assertNotIn("_ai_fallback_reason", clip)

    def test_rewrite_clip_hook_campaign_ost_kept_verbatim(self):
        clip = {"start": 0.0, "end": 10.0}
        settings = _settings(campaign_ost="Buy the course now",
                             campaign_ost_required=True)
        reason = muse_worker.rewrite_clip_hook(self._segments(), clip, settings)
        self.assertIn("campaign OST", reason)
        self.assertNotIn("_ai_rewrite", clip)
        self.assertEqual(clip["_ai_fallback_reason"], reason)

    def test_rewrite_clip_hook_no_speech(self):
        clip = {"start": 0.0, "end": 10.0}
        reason = muse_worker.rewrite_clip_hook([], clip, _settings())
        self.assertEqual(reason, "no opening speech in this clip")
        self.assertEqual(clip["_ai_fallback_reason"], reason)

    def test_rewrite_clip_hook_thin_opening_skipped(self):
        # Job 24: a 1–2 word opening must not be fed to the rewriter
        # — it would invent a hook from almost nothing. The Gemini
        # call must never happen for a thin opening.
        clip = {"start": 0.0, "end": 10.0}
        thin = [_segment(0.0, 5.0, "And by this")]
        with mock.patch.object(muse_worker, "gemini_rewrite_hook",
                               side_effect=AssertionError("must not call")):
            reason = muse_worker.rewrite_clip_hook(thin, clip, _settings())
        self.assertIn("too thin", reason)
        self.assertNotIn("_ai_rewrite", clip)
        self.assertEqual(clip["_ai_fallback_reason"], reason)

    def test_rewrite_clip_hook_success_stores_result(self):
        clip = {"start": 0.0, "end": 10.0}
        canned = {"hook": "Stop scrolling now", "title": "The Big Reveal",
                  "description": "A short description.", "hashtags": ["#viral"],
                  "model": "gemini-2.5-flash"}
        with mock.patch.object(muse_worker, "gemini_rewrite_hook",
                               return_value=(canned, None)):
            reason = muse_worker.rewrite_clip_hook(self._segments(), clip, _settings())
        self.assertEqual(reason, "ok")
        self.assertEqual(clip["_ai_rewrite"]["hook"], "Stop scrolling now")
        self.assertEqual(clip["_ai_rewrite"]["original_opening"],
                         "Today I will show you the trick nobody tells you about.")
        self.assertNotIn("_ai_fallback_reason", clip)

    def test_rewrite_clip_hook_api_failure_stores_reason(self):
        clip = {"start": 0.0, "end": 10.0}
        with mock.patch.object(muse_worker, "gemini_rewrite_hook",
                               return_value=(None, "API error 503 (retried once)")):
            reason = muse_worker.rewrite_clip_hook(self._segments(), clip, _settings())
        self.assertEqual(reason, "API error 503 (retried once)")
        self.assertNotIn("_ai_rewrite", clip)
        self.assertEqual(clip["_ai_fallback_reason"], "API error 503 (retried once)")

    # -- render: the hook is burned ---------------------------------

    def _render(self, tmp, ai_rewrite):
        src = tmp / "src.mp4"
        self._make_clip(src, duration=10)
        info = muse_worker.probe_summary(src)
        segments = self._segments()
        clip = {"start": 0.0, "end": 10.0}
        if ai_rewrite is not None:
            clip["_ai_rewrite"] = ai_rewrite
        out = tmp / "clip.mp4"
        settings = _settings(duration_seconds=10, clip_count=1,
                             layout="center_crop", captions_enabled=True,
                             on_screen_text=True, auto_zoom=False,
                             silence_removal=False, filler_removal=False)
        muse_worker.render_clip(src, clip, settings, segments, out, info, tmp)
        self.assertTrue(out.exists())
        ass_files = list(tmp.glob("*_headline.ass"))
        self.assertEqual(len(ass_files), 1, [p.name for p in tmp.iterdir()])
        return clip, ass_files[0].read_text(errors="ignore")

    def test_render_clip_burns_ai_hook(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            ai = {"hook": "Zebra Quantum Hook", "title": "The Big Reveal",
                  "description": "A short description.", "hashtags": ["#viral"],
                  "model": "gemini-2.5-flash",
                  "original_opening": "Today I will show you the trick."}
            clip, ass_text = self._render(tmp, ai)
            stats = clip["_batch1_stats"]
            self.assertTrue(stats["ai_hook_applied"])
            self.assertEqual(stats["ai_hook_text"], "Zebra Quantum Hook")
            self.assertEqual(stats["ost_burned_text"], "Zebra Quantum Hook")
            self.assertIn("Zebra Quantum Hook", ass_text)

    def test_render_clip_without_rewrite_burns_derived_headline(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            clip, ass_text = self._render(tmp, None)
            stats = clip["_batch1_stats"]
            self.assertFalse(stats["ai_hook_applied"])
            self.assertIsNotNone(stats["ost_burned_text"])
            self.assertNotEqual(stats["ost_burned_text"], "Zebra Quantum Hook")
            self.assertNotIn("Zebra Quantum Hook", ass_text)

    def test_render_clip_campaign_ost_never_rewritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "src.mp4"
            self._make_clip(src, duration=10)
            info = muse_worker.probe_summary(src)
            segments = self._segments()
            clip = {"start": 0.0, "end": 10.0,
                    "_ai_rewrite": {"hook": "Zebra Quantum Hook", "title": "T",
                                    "description": "D", "hashtags": [],
                                    "model": "gemini-2.5-flash"}}
            out = tmp / "clip.mp4"
            settings = _settings(duration_seconds=10, clip_count=1,
                                 layout="center_crop", captions_enabled=True,
                                 on_screen_text=True, auto_zoom=False,
                                 silence_removal=False, filler_removal=False,
                                 campaign_ost="Buy the course now",
                                 campaign_ost_required=True)
            muse_worker.render_clip(src, clip, settings, segments, out, info, tmp)
            self.assertTrue(out.exists())
            stats = clip["_batch1_stats"]
            self.assertFalse(stats["ai_hook_applied"])
            self.assertEqual(stats["ost_burned_text"], "Buy the course now")

    # -- job note ----------------------------------------------------

    def test_ready_note_ai_rewrite_line(self):
        clip = {"start": 0.0, "end": 10.0,
                "_ai_rewrite": {"hook": "H", "title": "T", "description": "D",
                                "model": "gemini-2.5-flash"},
                "_batch1_stats": {}}
        note = muse_worker._ready_note([clip], 1, [], rendered=[clip])
        self.assertIn("AI hook rewrite: 1 clip(s) — hook, title + description "
                      "written by Gemini (gemini-2.5-flash).", note or "")

    def test_ready_note_ai_fallback_line(self):
        clip = {"start": 0.0, "end": 10.0,
                "_ai_fallback_reason": "no API key configured",
                "_batch1_stats": {}}
        note = muse_worker._ready_note([clip], 1, [], rendered=[clip])
        self.assertIn("AI hook rewrite skipped: no API key configured — used "
                      "standard text.", note or "")

    def test_ready_note_silent_when_off(self):
        clip = {"start": 0.0, "end": 10.0, "_batch1_stats": {}}
        note = muse_worker._ready_note([clip], 1, [], rendered=[clip])
        self.assertNotIn("AI hook rewrite", note or "")


class Batch19Tests(unittest.TestCase):
    """Batch 19 (2026-11-29): prompt moment search, B-roll, transcript
    editor, campaign-strict guard. The worker side pins the
    deterministic prompt scoring, the guard's on/off table, the
    transcript-cut render (duration really shrinks), and the B-roll
    overlay (stock frames really appear — verified by pixel colour)
    against a local mock Pexels server (no key, no network)."""

    def _seg(self, start, end, text):
        words = text.split()
        span = (end - start) / max(1, len(words))
        ws = [{"start": start + i * span, "end": start + (i + 1) * span,
               "word": w} for i, w in enumerate(words)]
        return {"start": start, "end": end, "text": text, "words": ws}

    def _make_video(self, path, duration=12, colour="green", freq=440):
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c={colour}:s=640x360:d={duration}:r=30",
               "-f", "lavfi", "-i", f"sine=frequency={freq}:duration={duration}",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    def _frame_mean_rgb(self, video, at_seconds):
        """Mean (R, G, B) of one frame, via a PPM pipe — pure-python
        parse, no Pillow/OpenCV needed."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-ss", str(at_seconds), "-i", str(video),
               "-vframes", "1", "-f", "image2pipe", "-pix_fmt", "rgb24",
               "-vcodec", "ppm", "-"]
        proc = subprocess.run(cmd, capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = proc.stdout
        # P6 header: magic, width, height, maxval, then raw bytes.
        tokens = []
        pos = 0
        while len(tokens) < 4:
            end = data.index(b"\n", pos)
            line = data[pos:end].strip()
            pos = end + 1
            if line.startswith(b"#") or not line:
                continue
            tokens.extend(line.split())
        width, height = int(tokens[1]), int(tokens[2])
        raw = data[pos:pos + width * height * 3]
        self.assertEqual(len(raw), width * height * 3)
        n = width * height
        return (sum(raw[0::3]) / n, sum(raw[1::3]) / n, sum(raw[2::3]) / n)

    # -- prompt keywords + scoring -----------------------------------

    def test_prompt_keywords_stem_and_drop_stopwords(self):
        self.assertEqual(muse_worker._prompt_keywords("the funny part"),
                         ["funny"])
        self.assertEqual(muse_worker._prompt_keywords("tower climb"),
                         ["tower", "climb"])
        self.assertEqual(muse_worker._prompt_keywords("climbing towers"),
                         ["climb", "tower"])
        self.assertEqual(muse_worker._prompt_keywords("the"), [])

    def test_segment_prompt_score_phrase_bonus(self):
        keywords = ["tower", "climb"]
        full = muse_worker._segment_prompt_score(
            "Now the tower climb begins here.", keywords, "tower climb")
        self.assertEqual(full, 1.0)
        partial = muse_worker._segment_prompt_score(
            "The tower is very tall today.", keywords, "tower climb")
        self.assertEqual(partial, 0.5)
        none = muse_worker._segment_prompt_score(
            "Cooking rice at home tonight.", keywords, "tower climb")
        self.assertEqual(none, 0.0)

    def test_select_prompt_clips_around_best_match(self):
        segments = [
            self._seg(0.0, 10.0, "Welcome back to the channel today we talk about cooking rice at home."),
            self._seg(10.0, 20.0, "Now the tower climb begins watch how he climbs the tall tower slowly."),
            self._seg(20.0, 30.0, "And that is the end of the video thanks for watching."),
        ]
        settings = _settings(duration_mode="exact", duration_seconds=10,
                             clip_count=1, moment_prompt="tower climb")
        clips = muse_worker.select_prompt_clips(segments, 30.0, settings)
        self.assertEqual(len(clips), 1)
        clip = clips[0]
        self.assertEqual(clip["score"], 1.0)
        self.assertIn("prompt_match", clip["signals"])
        self.assertIn("tower climb", clip["reason"])
        # The window sits on the matching unit (10-20s), not elsewhere.
        self.assertLess(clip["start"], 12.0)
        self.assertGreater(clip["end"], 18.0)
        self.assertAlmostEqual(clip["duration"], 10.0, delta=0.6)

    def test_select_prompt_clips_no_match_returns_empty(self):
        segments = [self._seg(0.0, 10.0, "Cooking rice at home tonight.")]
        settings = _settings(duration_mode="exact", duration_seconds=10,
                             clip_count=1, moment_prompt="quantum physics")
        self.assertEqual(muse_worker.select_prompt_clips(segments, 30.0, settings), [])
        # A prompt of stopwords only has nothing to match on.
        settings = _settings(moment_prompt="the")
        self.assertEqual(muse_worker.select_prompt_clips(segments, 30.0, settings), [])

    # -- campaign-strict guard ----------------------------------------

    def _campaign_settings(self, brief, **overrides):
        base = {"job_type": "campaign", "campaign_brief": brief,
                "ai_hook_rewrite": True, "b_roll": True,
                "pattern_interrupts": True, "loop_perfect": True,
                "dynamic_headline": True, "emotion_emphasis": True,
                "scroll_stopper": True, "sfx": "whoosh",
                "stabilization": True, "denoise_cleanup": True,
                "speed_ramps": True, "colour_grade": "auto",
                "face_tracking": True, "auto_zoom": True}
        base.update(overrides)
        return base

    def test_campaign_guard_turns_extras_off(self):
        guarded, skipped = muse_worker.apply_campaign_guard(
            self._campaign_settings("Make a 30s video. Use the official sound."))
        for key in ("ai_hook_rewrite", "b_roll", "pattern_interrupts",
                    "loop_perfect", "dynamic_headline", "emotion_emphasis",
                    "scroll_stopper", "speed_ramps"):
            self.assertFalse(guarded[key], key)
        self.assertEqual(guarded["sfx"], "none")
        for label in ("AI hook rewrite", "B-roll", "pattern interrupts",
                      "loop-perfect", "dynamic headlines", "emotion emphasis",
                      "scroll-stopper first frame", "speed ramps", "SFX"):
            self.assertIn(label, skipped)
        # Neutral quality + framing are untouched by the guard. Speed
        # ramps are NOT neutral: they are a creative effect that drags
        # the vocals on a singing video, so campaign jobs never get them.
        for key in ("stabilization", "denoise_cleanup",
                    "face_tracking", "auto_zoom"):
            self.assertTrue(guarded[key], key)
        self.assertEqual(guarded["colour_grade"], "auto")

    def test_campaign_guard_self_job_unchanged(self):
        settings = self._campaign_settings("")
        settings["job_type"] = "myself"
        guarded, skipped = muse_worker.apply_campaign_guard(settings)
        self.assertEqual(guarded, settings)
        self.assertEqual(skipped, [])

    def test_campaign_guard_brief_asking_broll_keeps_it_on(self):
        guarded, skipped = muse_worker.apply_campaign_guard(
            self._campaign_settings("Add B-roll of the city skyline."))
        self.assertTrue(guarded["b_roll"])
        self.assertNotIn("B-roll", skipped)
        self.assertIn("AI hook rewrite", skipped)

    def test_campaign_guard_negated_broll_stays_off(self):
        guarded, skipped = muse_worker.apply_campaign_guard(
            self._campaign_settings("Do not add any B-roll to this video."))
        self.assertFalse(guarded["b_roll"])
        self.assertIn("B-roll", skipped)

    def test_campaign_guard_already_off_extras_not_listed(self):
        guarded, skipped = muse_worker.apply_campaign_guard(
            self._campaign_settings("Make a video.", loop_perfect=False,
                                    b_roll=False, sfx="none"))
        self.assertNotIn("loop-perfect", skipped)
        self.assertNotIn("B-roll", skipped)
        self.assertNotIn("SFX", skipped)
        self.assertIn("AI hook rewrite", skipped)

    def test_brief_requires_music_markers(self):
        self.assertFalse(muse_worker._brief_requires_music(
            {"campaign_parsed": {"music_allowed": False}}))
        self.assertTrue(muse_worker._brief_requires_music(
            {"campaign_brief": "Background music required for this edit."}))
        self.assertFalse(muse_worker._brief_requires_music(
            {"campaign_brief": "The music in the video is nice."}))

    def test_music_bed_suppressed_for_campaign_without_requirement(self):
        job = {"id": 1, "settings": self._campaign_settings("Make a video."),
               "music_bed_url": "http://example.invalid/bed.mp3",
               "music_bed_name": "bed.mp3"}
        path, name, note = muse_worker._download_music_bed(None, job, Path("/tmp"))
        self.assertIsNone(path)
        self.assertEqual(name, "bed.mp3")
        self.assertEqual(note, muse_worker.CAMPAIGN_MUSIC_BED_NOTE)

    def test_rewrite_clip_hook_campaign_sets_fallback_without_calling_gemini(self):
        clip: dict = {}
        settings = self._campaign_settings("Make a video.")
        with mock.patch.object(
                muse_worker, "gemini_rewrite_hook",
                side_effect=AssertionError("Gemini must not be called")):
            reason = muse_worker.rewrite_clip_hook(
                [self._seg(0.0, 5.0, "Hello world today.")], clip, settings)
        self.assertEqual(
            reason, "Campaign job — brief rules only, AI hook rewrite skipped")
        self.assertEqual(clip["_ai_fallback_reason"], reason)

    # -- B-roll segments + keywords ------------------------------------

    def test_broll_segments_shape(self):
        self.assertEqual(muse_worker._broll_segments(5.0), [])
        one = muse_worker._broll_segments(10.0)
        self.assertEqual(len(one), 1)
        self.assertGreaterEqual(one[0][0], 1.5)
        self.assertAlmostEqual(one[0][1] - one[0][0], 2.0, delta=0.01)
        two = muse_worker._broll_segments(40.0)
        self.assertEqual(len(two), 2)
        total = sum(e - s for s, e in two)
        self.assertLessEqual(total, 0.4 * 40.0)
        self.assertLess(two[0][1], two[1][0])

    def test_broll_keywords_from_clip_text(self):
        clip = {"text": "The tower climb was amazing the tower was tall and the climb was hard"}
        self.assertEqual(muse_worker._broll_keywords(clip), ["climb", "tower"])

    # -- transcript cuts render -----------------------------------------

    def test_transcript_cuts_render_shortens_clip(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            src = tmp / "src.mp4"
            self._make_video(src, duration=12)
            info = muse_worker.probe_summary(src)
            segments = [self._seg(0.0, 12.0,
                                   "one two three four five six seven eight")]
            clip = {"start": 0.0, "end": 12.0, "duration": 12.0,
                    "_transcript_cuts": [(5.0, 7.0)]}
            out = tmp / "clip.mp4"
            settings = _settings(duration_mode="exact", duration_seconds=12,
                                 clip_count=1, layout="center_crop",
                                 captions_enabled=False, auto_zoom=False,
                                 silence_removal=False, filler_removal=False)
            muse_worker.render_clip(src, clip, settings, segments,
                                    out, info, tmp)
            self.assertTrue(out.exists())
            rendered = muse_worker.probe_summary(out)
            self.assertAlmostEqual(rendered["duration"], 10.0, delta=0.6)
            self.assertEqual(
                clip["_batch1_stats"]["transcript_cut_seconds"], 2.0)

    # -- B-roll overlay + mock Pexels ------------------------------------

    def test_broll_overlay_shows_stock_frames(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip_path = tmp / "clip.mp4"
            stock_path = tmp / "stock.mp4"
            self._make_video(clip_path, duration=10, colour="green")
            self._make_video(stock_path, duration=5, colour="red")
            out = tmp / "broll.mp4"
            muse_worker._apply_broll_overlay(
                clip_path, stock_path, [(4.0, 7.0)], out,
                _settings(), 640, 360)
            self.assertTrue(out.exists())
            # Before the overlay: green. Inside it: red.
            r0, g0, _b0 = self._frame_mean_rgb(out, 2.0)
            self.assertGreater(g0, r0)
            r1, g1, _b1 = self._frame_mean_rgb(out, 5.0)
            self.assertGreater(r1, g1)
            self.assertGreater(r1, 100)

    def _start_mock_pexels(self, stock_bytes):
        """A local Pexels stand-in: /videos/search returns one video
        whose file link points back at this server's /stock.mp4."""

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802 - stdlib name
                if self.path.startswith("/videos/search"):
                    link = (f"http://127.0.0.1:{self.server.server_port}"
                            f"/stock.mp4")
                    payload = {"total_results": 1, "videos": [{
                        "id": 123,
                        "url": "https://www.pexels.com/video/test-123/",
                        "video_files": [
                            {"id": 1, "quality": "hd",
                             "file_type": "video/mp4",
                             "width": 720, "height": 1280, "link": link},
                        ]}]}
                    body = json.dumps(payload).encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                elif self.path == "/stock.mp4":
                    body = self.server.stock_bytes
                    self.send_response(200)
                    self.send_header("Content-Type", "video/mp4")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                else:
                    self.send_response(404)
                    self.end_headers()

            def log_message(self, *args):  # noqa: D102 - silence
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.stock_bytes = stock_bytes
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    def test_pexels_search_and_download_via_mock(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            stock_path = tmp / "stock.mp4"
            self._make_video(stock_path, duration=5, colour="red")
            server = self._start_mock_pexels(stock_path.read_bytes())
            try:
                base = f"http://127.0.0.1:{server.server_address[1]}"
                with mock.patch.dict(os.environ, {"PEXELS_API_URL": base}):
                    ctx = {"key": "fake-key", "cache": {}}
                    stock, reason = muse_worker._fetch_stock(
                        ctx, ["tower"], "9:16", tmp, 1080)
                self.assertIsNone(reason)
                self.assertIsNotNone(stock)
                assert stock is not None
                self.assertTrue(stock["path"].exists())
                self.assertEqual(stock["page_url"],
                                 "https://www.pexels.com/video/test-123/")
                self.assertTrue(stock["file_url"].endswith("/stock.mp4"))
                info = muse_worker._probe_video_info(stock["path"])
                self.assertIsNotNone(info)
                assert info is not None
                self.assertGreater(info["duration"], 2.0)
                # The second fetch for the same query reuses the cache.
                with mock.patch.dict(os.environ, {"PEXELS_API_URL": base}):
                    stock2, _ = muse_worker._fetch_stock(
                        ctx, ["tower"], "9:16", tmp, 1080)
                self.assertEqual(stock2["path"], stock["path"])
            finally:
                server.shutdown()
                server.server_close()

    def test_pexels_search_401_is_honest_reason(self):
        class Handler401(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802 - stdlib name
                self.send_response(401)
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *args):  # noqa: D102 - silence
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler401)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            base = f"http://127.0.0.1:{server.server_address[1]}"
            with mock.patch.dict(os.environ, {"PEXELS_API_URL": base}):
                videos, reason = muse_worker._pexels_search(
                    "bad-key", "tower", "portrait")
            self.assertIsNone(videos)
            self.assertIn("401", reason or "")
        finally:
            server.shutdown()
            server.server_close()


class HookVariantsTests(unittest.TestCase):
    """Batch 25 — hook variants: 3 distinct hooks per clip, all from
    the clip's own spoken words. The tests pin the three sources
    (AI hook / later-window headline / derived title), the
    de-duplication, and the two honest [] cases (campaign, thin
    transcript) — never a canned hook.
    """

    def _seg(self, start, end, text):
        words = text.split()
        span = (end - start) / max(1, len(words))
        ws = [{"start": start + i * span, "end": start + (i + 1) * span,
               "word": w} for i, w in enumerate(words)]
        return {"start": start, "end": end, "text": text, "words": ws}

    def _segments(self):
        # Opening window (0-10s) and a DIFFERENT later window
        # (10-20s) so variant 2 cannot equal variant 1. The source
        # runs to 30s — past the 20s clip — and the word "secret"
        # recurs there, so the whole-source title (variant 3) lands
        # outside the clip.
        return [self._seg(0.0, 5.0, "Today I will show you the trick nobody tells you about."),
                self._seg(5.0, 10.0, "It takes ten seconds and it works every single time."),
                self._seg(10.0, 15.0, "The secret ingredient is patience and a steady hand."),
                self._seg(15.0, 20.0, "Now watch the final result come together beautifully."),
                self._seg(20.0, 25.0, "The secret nobody shares is the secret to everything online."),
                self._seg(25.0, 30.0, "Keep the secret safe and the secret will keep you winning.")]

    def _clip(self):
        return {"start": 0.0, "end": 20.0, "duration": 20.0,
                "words": 0, "text": ""}

    def test_three_distinct_variants_from_real_words(self):
        variants = muse_worker.generate_hook_variants(
            self._segments(), self._clip(), {})
        self.assertEqual(len(variants), 3)
        self.assertEqual(len({v.lower() for v in variants}), 3)
        for v in variants:
            self.assertGreaterEqual(len(v.split()), 2)
            self.assertLessEqual(len(v), 120)
        # Every word in every variant is a word the transcript
        # actually spoke (no invented text).
        spoken = {w.strip(".,!?").lower()
                  for s in self._segments() for w in s["text"].split()}
        for v in variants:
            for word in v.split():
                self.assertIn(word.strip(".,!?").lower(), spoken)

    def test_ai_hook_becomes_variant_one(self):
        clip = self._clip()
        clip["_ai_rewrite"] = {"hook": "Stop scrolling right now"}
        variants = muse_worker.generate_hook_variants(
            self._segments(), clip, {})
        self.assertEqual(variants[0], "Stop scrolling right now")
        self.assertEqual(len(variants), 3)

    def test_duplicate_sources_collapse(self):
        # A clip whose later window repeats the opening headline
        # yields fewer than 3 variants — never a padded duplicate.
        segs = [self._seg(0.0, 5.0, "Today I will show you the trick nobody tells you about."),
                self._seg(5.0, 10.0, "Today I will show you the trick nobody tells you about.")]
        variants = muse_worker.generate_hook_variants(segs, self._clip(), {})
        self.assertEqual(len(variants), len({v.lower() for v in variants}))

    def test_campaign_job_gets_no_variants(self):
        clip = self._clip()
        settings = {"campaign_brief": "Brand: Test. Required OST: \"Buy now\"."}
        self.assertEqual(
            muse_worker.generate_hook_variants(self._segments(), clip, settings), [])

    def test_thin_transcript_gets_no_variants(self):
        segs = [self._seg(0.0, 5.0, "Hello world today.")]
        self.assertEqual(
            muse_worker.generate_hook_variants(segs, self._clip(), {}), [])

    def test_silent_clip_gets_no_variants(self):
        self.assertEqual(
            muse_worker.generate_hook_variants([], self._clip(), {}), [])


class Batch21Tests(unittest.TestCase):
    """Batch 21 (2026-11-29): auto chapters, wider transcription
    languages, and the user-picked B-roll clip (Stock Library).
    Chapters are derived from the job's own words; the language map
    is pinned so the wizard list and the worker cannot drift apart;
    a picked B-roll URL is only ever a Pexels file (or the local
    mock base when PEXELS_API_URL is set)."""

    def _segments(self, duration, step=10.0):
        """Even transcript segments across ``duration`` seconds."""
        out = []
        t = 0.0
        i = 0
        while t < duration:
            end = min(duration, t + step)
            out.append({
                "start": round(t, 2), "end": round(end, 2),
                "text": f"Chapter number {i} talking about the plan "
                        f"for the next part of the video here",
            })
            t = end
            i += 1
        return out

    def test_derive_chapters_short_source_one_chapter(self):
        chapters = muse_worker.derive_chapters(self._segments(52), 52)
        self.assertEqual(len(chapters), 1)
        self.assertEqual(chapters[0]["start"], 0.0)
        self.assertAlmostEqual(chapters[0]["end"], 52.0)
        # Title is the speaker's own first words, title-cased.
        self.assertEqual(chapters[0]["title"], "Chapter Number 0 Talking About")

    def test_derive_chapters_long_source_splits(self):
        chapters = muse_worker.derive_chapters(self._segments(240), 240)
        self.assertGreaterEqual(len(chapters), 3)
        self.assertLessEqual(len(chapters), 5)
        for ch in chapters:
            self.assertLessEqual(ch["end"] - ch["start"], 150.0)
            self.assertTrue(ch["title"])
        # Monotonic, gapless coverage of the source.
        self.assertEqual(chapters[0]["start"], 0.0)
        for prev, nxt in zip(chapters, chapters[1:]):
            self.assertEqual(nxt["start"], prev["end"])
        self.assertAlmostEqual(chapters[-1]["end"], 240.0)

    def test_derive_chapters_silent_source_empty(self):
        self.assertEqual(muse_worker.derive_chapters([], 120), [])
        self.assertEqual(muse_worker.derive_chapters(
            [{"start": 0.0, "end": 5.0, "text": "   "}], 120), [])
        self.assertEqual(muse_worker.derive_chapters(
            self._segments(30), 0), [])

    def test_derive_chapters_fragment_opening_skipped(self):
        # Job 24 (live, 2026-11-30): the opening segment "And by
        # this" became a chapter titled "And By This" — one content
        # word, a fragment. A block whose opening cannot supply a
        # real title falls back to the next segment; a block with no
        # qualifying segment gets no chapter at all.
        segs = [
            {"start": 0.0, "end": 5.0, "text": "And by this"},
            {"start": 5.0, "end": 15.0,
             "text": "Growing tomatoes at home is easier than you think."},
        ]
        chapters = muse_worker.derive_chapters(segs, 60.0)
        self.assertEqual(len(chapters), 1)
        self.assertIn("tomato", chapters[0]["title"].lower())
        # All-fragment source: no chapters, never a fragment title.
        self.assertEqual(muse_worker.derive_chapters(
            [{"start": 0.0, "end": 5.0, "text": "And by this"}], 60.0), [])

    def test_language_map_covers_new_languages(self):
        expected = {
            "es": "es", "fr": "fr", "de": "de", "pt": "pt", "ar": "ar",
            "tr": "tr", "id": "id", "bn": "bn", "pa": "pa", "ta": "ta",
            "te": "te", "ru": "ru", "ja": "ja", "ko": "ko", "zh": "zh",
            "it": "it", "nl": "nl", "pl": "pl", "uk": "uk", "vi": "vi",
            "th": "th", "fa": "fa", "ps": "ps",
        }
        for value, code in expected.items():
            self.assertEqual(muse_worker.LANGUAGE_MAP.get(value), code)
            self.assertEqual(
                muse_worker.TRANSLATION_SOURCES.get(value), code)
        # Legacy values unchanged; unknown values fall back to auto.
        self.assertEqual(muse_worker.LANGUAGE_MAP["english"], "en")
        self.assertEqual(muse_worker.LANGUAGE_MAP["roman_urdu"], "ur")
        self.assertEqual(muse_worker.LANGUAGE_MAP["hindi"], "hi")
        self.assertIsNone(muse_worker.LANGUAGE_MAP["auto"])
        self.assertIsNone(muse_worker.LANGUAGE_MAP.get("xx"))
        self.assertEqual(len(muse_worker.LANGUAGE_MAP), 27)

    def test_broll_picked_url_allowlist(self):
        self.assertTrue(muse_worker._broll_picked_url_ok(
            "https://videos.pexels.com/video-files/123/123-uhd.mp4"))
        self.assertFalse(muse_worker._broll_picked_url_ok(
            "https://evil.example.com/clip.mp4"))
        self.assertFalse(muse_worker._broll_picked_url_ok(
            "https://videos.pexels.com.evil.example.com/clip.mp4"))
        self.assertFalse(muse_worker._broll_picked_url_ok("not a url"))
        # The real host is https-only.
        self.assertFalse(muse_worker._broll_picked_url_ok(
            "http://videos.pexels.com/video-files/1/1.mp4"))
        # The mock base is accepted only while PEXELS_API_URL is set.
        with mock.patch.dict(os.environ, {},
                             clear=False):
            os.environ.pop("PEXELS_API_URL", None)
            self.assertFalse(muse_worker._broll_picked_url_ok(
                "http://127.0.0.1:9/stock.mp4"))
        with mock.patch.dict(os.environ,
                             {"PEXELS_API_URL": "http://127.0.0.1:9"}):
            self.assertTrue(muse_worker._broll_picked_url_ok(
                "http://127.0.0.1:9/stock.mp4"))
            self.assertFalse(muse_worker._broll_picked_url_ok(
                "http://127.0.0.1:10/stock.mp4"))

    def _make_video(self, path, duration=12, colour="green", freq=440):
        """A tiny synthetic clip (same helper shape as Batch19's)."""
        colour_map = {"green": "0x00ff00", "red": "0xff0000"}
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c={colour_map[colour]}:s=320x240:d={duration}",
               "-f", "lavfi", "-i",
               f"sine=frequency={freq}:duration={duration}",
               "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p",
               "-c:a", "aac", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def _start_mock_stock(self, stock_bytes):
        """A local server that answers one stock file at /stock.mp4."""

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802 - stdlib name
                if self.path == "/stock.mp4":
                    body = self.server.stock_bytes
                    self.send_response(200)
                    self.send_header("Content-Type", "video/mp4")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                else:
                    self.send_response(404)
                    self.end_headers()

            def log_message(self, *args):  # noqa: D102 - silence
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.stock_bytes = stock_bytes
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    def test_fetch_picked_stock_via_mock(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            stock_path = tmp / "stock.mp4"
            self._make_video(stock_path, duration=5, colour="red")
            server = self._start_mock_stock(stock_path.read_bytes())
            try:
                base = f"http://127.0.0.1:{server.server_address[1]}"
                with mock.patch.dict(os.environ, {"PEXELS_API_URL": base}):
                    ctx = {"key": None, "reason": None, "cache": {},
                           "picked_url": f"{base}/stock.mp4", "picked": None}
                    stock, reason = muse_worker._fetch_picked_stock(
                        ctx, tmp, 1080)
                self.assertIsNone(reason)
                self.assertIsNotNone(stock)
                assert stock is not None
                self.assertTrue(stock["path"].exists())
                info = muse_worker._probe_video_info(stock["path"])
                self.assertIsNotNone(info)
                assert info is not None
                self.assertGreater(info["duration"], 2.0)
                # Second call reuses the download.
                with mock.patch.dict(os.environ, {"PEXELS_API_URL": base}):
                    stock2, _ = muse_worker._fetch_picked_stock(ctx, tmp, 1080)
                self.assertEqual(stock2["path"], stock["path"])
            finally:
                server.shutdown()
                server.server_close()

    def test_fetch_picked_stock_rejects_foreign_host(self):
        with tempfile.TemporaryDirectory() as d:
            ctx = {"key": None, "reason": None, "cache": {},
                   "picked_url": "https://evil.example.com/clip.mp4",
                   "picked": None}
            stock, reason = muse_worker._fetch_picked_stock(ctx, Path(d), 1080)
            self.assertIsNone(stock)
            self.assertIn("Pexels", reason or "")

    def test_fetch_picked_stock_too_short(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            stock_path = tmp / "stock.mp4"
            self._make_video(stock_path, duration=1, colour="red")
            server = self._start_mock_stock(stock_path.read_bytes())
            try:
                base = f"http://127.0.0.1:{server.server_address[1]}"
                with mock.patch.dict(os.environ, {"PEXELS_API_URL": base}):
                    ctx = {"key": None, "reason": None, "cache": {},
                           "picked_url": f"{base}/stock.mp4", "picked": None}
                    stock, reason = muse_worker._fetch_picked_stock(
                        ctx, tmp, 1080)
                self.assertIsNone(stock)
                self.assertIn("too short", reason or "")
            finally:
                server.shutdown()
                server.server_close()


    def _run_process_job_note(self, job, api, clip_setup=None):
        """process_job with every heavy step stubbed (same shape as
        Batch18WorkflowTests._run_process_job_note): the fake render
        copies a real clip so the upload really runs and the Ready
        note is recorded on the FakeApi. Used only to pin the note
        text. clip_setup, when given, is called with each clip dict
        the fake render sees — so a test can stash the stats a real
        render would (a music bed, an applied B-roll overlay)."""
        segments = [_segment(10.0, 30.0, "One good story here now.")]
        energy = [0.05] * 200
        real_probe = muse_worker.probe_summary

        def fake_probe(path):
            if str(path) == "/tmp/fake-source.mp4":
                return {"duration": 200.0, "width": 576, "height": 1280,
                        "video_codec": "h264", "fps": 30.0,
                        "has_audio": True}
            return real_probe(path)

        def fake_extract_audio(source, wav_path):
            Path(wav_path).write_bytes(b"\x00" * (44 + 200 * 32000))

        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            fixture = tmp / "fixture.mp4"
            self._make_video(fixture, duration=12)

            def fake_render_clip(source, clip, settings, segs, out_path,
                                 source_info, job_dir, music_bed_path=None):
                if clip_setup is not None:
                    clip_setup(clip)
                Path(out_path).write_bytes(fixture.read_bytes())

            with mock.patch.object(muse_worker, "acquire_source",
                                   return_value=(Path("/tmp/fake-source.mp4"),
                                                 "stubbed")), \
                mock.patch.object(muse_worker, "probe_summary",
                                  side_effect=fake_probe), \
                mock.patch.object(muse_worker, "extract_audio",
                                  side_effect=fake_extract_audio), \
                mock.patch.object(muse_worker, "transcribe",
                                  return_value=segments), \
                mock.patch.object(muse_worker, "wav_rms_profile",
                                  return_value=energy), \
                mock.patch.object(muse_worker, "face_profile",
                                  return_value=[]), \
                mock.patch.object(muse_worker, "render_clip",
                                  side_effect=fake_render_clip), \
                mock.patch.object(muse_worker, "validate_clip",
                                  return_value={"duration": 20.0, "width": 1080,
                                                "height": 1920,
                                                "size_bytes": 1234}), \
                mock.patch.object(muse_worker, "extract_thumbnail",
                                  return_value=None):
                muse_worker.process_job(api, job)

    def test_process_job_forced_language_note_leads(self):
        """Regression (proof job 125, 2026-11-29): the forced-language
        line lived in extra_notes, appended at the end of the Ready
        note — the note is truncated at 1000 chars, and on a
        feature-rich job the language line was cut off entirely
        (job 125's note hit exactly 1000 chars with no language
        line). The language defines what the captions are, so it
        is a lead line now: the note starts with it."""
        job = {"id": 98, "state": "queued", "stale": False,
               "settings": _settings(clip_count=1, duration_seconds=20,
                                     captions_language="es")}
        api = FakeApi(job)
        self._run_process_job_note(job, api)
        ready = [s for s in api.statuses if s["status"] == "Ready"]
        self.assertEqual(len(ready), 1)
        note = ready[0].get("note") or ""
        self.assertTrue(
            note.startswith("Transcription language: Spanish."),
            note[:120])

    def test_process_job_unknown_language_note_leads(self):
        """Same lead rule for the honest fallback: an unsupported
        requested language is named up front, never buried."""
        job = {"id": 98, "state": "queued", "stale": False,
               "settings": _settings(clip_count=1, duration_seconds=20,
                                     captions_language="xx")}
        api = FakeApi(job)
        self._run_process_job_note(job, api)
        ready = [s for s in api.statuses if s["status"] == "Ready"]
        self.assertEqual(len(ready), 1)
        note = ready[0].get("note") or ""
        self.assertTrue(
            note.startswith(
                "Caption language 'xx' is not supported — auto-detected"),
            note[:120])

    def test_process_job_music_bed_note_leads(self):
        """Regression (proof jobs 124/126, 2026-11-29): the music-bed
        line lived in extra_notes and was cut off by the 1000-char
        truncation on feature-rich jobs — the job's note never named
        the bed the user picked. A bed is a choice the user made for
        this job, so it leads the note with the other lead lines."""
        job = {"id": 98, "state": "queued", "stale": False,
               "settings": _settings(clip_count=1, duration_seconds=20)}
        api = FakeApi(job)

        def stash_bed(clip):
            clip["_batch1_stats"] = {"music_bed": "Upbeat loop — mistermender"}

        self._run_process_job_note(job, api, clip_setup=stash_bed)
        ready = [s for s in api.statuses if s["status"] == "Ready"]
        self.assertEqual(len(ready), 1)
        note = ready[0].get("note") or ""
        self.assertIn(
            "Music bed: Upbeat loop — mistermender (ducked under speech).",
            note[:400], note[:400])

    def test_process_job_broll_note_leads(self):
        """Same lead rule for a picked B-roll clip: the overlay line
        was cut off by truncation on proof job 126 (note hit exactly
        1000 chars with no B-roll line). The picked clip needs no
        Pexels key, so the no-key reason stays clear and the applied
        line leads."""
        job = {"id": 98, "state": "queued", "stale": False,
               "settings": _settings(
                   clip_count=1, duration_seconds=20, b_roll=True,
                   b_roll_video_url="https://videos.pexels.com/video-files/1/test.mp4")}
        api = FakeApi(job)

        # The overlay itself is proven by the real proof job 126;
        # here only the note line is pinned, so the overlay step is
        # stubbed to record an applied B-roll on the clip.
        def fake_apply_broll(ctx, job_dir, clip_path, clip,
                             ratio_settings, info):
            clip["_broll"] = {"applied": True, "segments": [[1.0, 4.0]],
                              "page_url": None,
                              "file_url": "https://videos.pexels.com/video-files/1/test.mp4"}
            return clip_path

        with mock.patch.object(muse_worker, "_apply_broll_for_clip",
                               side_effect=fake_apply_broll):
            self._run_process_job_note(job, api)
        ready = [s for s in api.statuses if s["status"] == "Ready"]
        self.assertEqual(len(ready), 1)
        note = ready[0].get("note") or ""
        self.assertIn(
            "B-roll: stock footage over 1 of 1 clip(s) (Pexels).",
            note[:400], note[:400])


class Batch22Tests(unittest.TestCase):
    """Batch 22 (2026-11-29): AI voiceover / TTS, voice clone +
    overdub, dubbing, background removal. TTS + the provider call
    are proven against injectable transports / a local mock server
    (no key, no network); the audio mixes and the cutout render
    run on real ffmpeg clips; the campaign guard pins the skip
    table; the Ready note pins both the applied and the honest
    skipped lines."""

    # -- helpers -----------------------------------------------------

    def _make_video(self, path, duration=6, colour="green", freq=440,
                    size="320x240"):
        """A tiny synthetic clip (same helper shape as Batch19's)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c={colour}:s={size}:d={duration}:r=30",
               "-f", "lavfi", "-i", f"sine=frequency={freq}:duration={duration}",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    def _make_wav(self, path, freq=880, duration=3.0, rate=24000):
        """A real sine WAV via the stdlib wave module."""
        import math as _math
        import struct as _struct
        import wave as _wave
        n = int(rate * duration)
        with _wave.open(str(path), "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(rate)
            frames = b"".join(
                _struct.pack("<h", int(12000 * _math.sin(
                    2 * _math.pi * freq * i / rate)))
                for i in range(n))
            wav.writeframes(frames)

    def _decode_audio_mono(self, video):
        """Decode a clip's audio to 16 kHz mono s16le samples (numpy
        array) — for proving a mixed track really contains the new
        voice. Skips the caller when numpy is unavailable."""
        if _np_for_tests is None:
            self.skipTest("numpy not available (venv-only)")
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error", "-i", str(video),
               "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"]
        proc = subprocess.run(cmd, capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return _np_for_tests.frombuffer(proc.stdout, dtype=_np_for_tests.int16)

    def _freq_magnitudes(self, samples, freqs):
        """Magnitude of each frequency in a mono sample array (rFFT)."""
        import numpy as _np
        spec = _np.abs(_np.fft.rfft(samples.astype(float)))
        rate = 16000
        out = {}
        for freq in freqs:
            idx = int(round(freq * len(samples) / rate))
            out[freq] = float(spec[max(0, idx - 2):idx + 3].max())
        return out

    def _frame_mean_rgb(self, video, at_seconds):
        """Mean (R, G, B) of one frame, via a PPM pipe (Batch19 shape)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-ss", str(at_seconds), "-i", str(video),
               "-vframes", "1", "-f", "image2pipe", "-pix_fmt", "rgb24",
               "-vcodec", "ppm", "-"]
        proc = subprocess.run(cmd, capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = proc.stdout
        tokens = []
        pos = 0
        while len(tokens) < 4:
            end = data.index(b"\n", pos)
            line = data[pos:end].strip()
            pos = end + 1
            if line.startswith(b"#") or not line:
                continue
            tokens.extend(line.split())
        width, height = int(tokens[1]), int(tokens[2])
        raw = data[pos:pos + width * height * 3]
        self.assertEqual(len(raw), width * height * 3)
        n = width * height
        return (sum(raw[0::3]) / n, sum(raw[1::3]) / n, sum(raw[2::3]) / n)

    def _seg(self, start, end, text):
        words = text.split()
        span = (end - start) / max(1, len(words))
        ws = [{"start": start + i * span, "end": start + (i + 1) * span,
               "word": w} for i, w in enumerate(words)]
        return {"start": start, "end": end, "text": text, "words": ws}

    def _gemini_tts_post(self, wav_bytes, mime="audio/wav"):
        """A fake Gemini TTS transport: asserts the call shape
        (AUDIO modality + voice name) and answers with real WAV
        bytes as base64 inline data, Gemini-shaped."""
        import base64 as _b64
        seen = {}

        def fake_post(url, body, timeout):
            seen["url"] = url
            seen["body"] = body
            cfg = body["generationConfig"]
            self.assertEqual(cfg["responseModalities"], ["AUDIO"])
            voice = cfg["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"]
            seen["voice"] = voice
            payload = {"candidates": [{"content": {"parts": [
                {"inlineData": {"mimeType": mime,
                                "data": _b64.b64encode(wav_bytes).decode()}}]}}]}
            return 200, payload, None

        return fake_post, seen

    # -- Gemini TTS --------------------------------------------------

    def test_synthesize_tts_writes_real_wav_from_gemini_shape(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            wav_src = tmp / "src.wav"
            self._make_wav(wav_src, freq=880, duration=2.0)
            fake_post, seen = self._gemini_tts_post(wav_src.read_bytes())
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
                result = muse_worker.synthesize_tts(
                    "Hello world", "Puck", None, tmp / "out.wav",
                    _post=fake_post)
            self.assertIsNone(result["reason"])
            self.assertEqual(result["voice"], "Puck")
            self.assertEqual(seen["voice"], "Puck")
            self.assertTrue(result["path"].exists())
            import wave as _wave
            with _wave.open(str(result["path"]), "rb") as wav:
                self.assertEqual(wav.getnchannels(), 1)
                self.assertGreater(wav.getnframes(), 1000)

    def test_synthesize_tts_pcm_payload_is_wrapped_as_wav(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            wav_src = tmp / "src.wav"
            self._make_wav(wav_src, freq=880, duration=1.0)
            # Raw PCM: strip the 44-byte WAV header, serve as L16.
            pcm = wav_src.read_bytes()[44:]
            fake_post, _seen = self._gemini_tts_post(
                pcm, mime="audio/L16;rate=24000")
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
                result = muse_worker.synthesize_tts(
                    "Hello world", None, None, tmp / "out.wav",
                    _post=fake_post)
            self.assertIsNone(result["reason"])
            self.assertEqual(result["voice"], "Kore")  # None -> default
            self.assertTrue(result["path"].exists())
            import wave as _wave
            with _wave.open(str(result["path"]), "rb") as wav:
                self.assertEqual(wav.getframerate(), 24000)

    def test_synthesize_tts_no_key_is_honest_skip(self):
        with tempfile.TemporaryDirectory() as d:
            with mock.patch.object(muse_worker, "load_gemini_key",
                                   return_value=""):
                result = muse_worker.synthesize_tts(
                    "Hello world", "Kore", None, Path(d) / "out.wav")
            self.assertIsNone(result["path"])
            self.assertIn("no Gemini API key", result["reason"])
            self.assertFalse((Path(d) / "out.wav").exists())

    def test_synthesize_tts_api_failure_is_honest_skip(self):
        def failing_post(url, body, timeout):
            return 500, None, "HTTP 500"

        with tempfile.TemporaryDirectory() as d:
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
                result = muse_worker.synthesize_tts(
                    "Hello world", "Kore", None, Path(d) / "out.wav",
                    _post=failing_post)
            self.assertIsNone(result["path"])
            self.assertIn("failed", result["reason"])

    def test_synthesize_tts_rejected_voice_retries_as_kore(self):
        def post(url, body, timeout):
            voice = body["generationConfig"]["speechConfig"]["voiceConfig"][
                "prebuiltVoiceConfig"]["voiceName"]
            if voice != "Kore":
                return 400, None, "HTTP 400"
            import base64 as _b64
            import io as _io
            import wave as _wave
            buf = _io.BytesIO()
            with _wave.open(buf, "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(24000)
                wav.writeframes(b"\x00\x00" * 24000)
            payload = {"candidates": [{"content": {"parts": [
                {"inlineData": {"mimeType": "audio/wav",
                                "data": _b64.b64encode(buf.getvalue()).decode()}}]}}]}
            return 200, payload, None

        with tempfile.TemporaryDirectory() as d:
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
                result = muse_worker.synthesize_tts(
                    "Hello world", "NotARealVoice", None,
                    Path(d) / "out.wav", _post=post)
            self.assertIsNone(result["reason"])
            self.assertEqual(result["voice"], "Kore")

    # -- narration mixing --------------------------------------------

    def test_mix_narration_adds_audible_narration_ducked_original(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            self._make_video(clip, duration=6, freq=440)
            narr = tmp / "narr.wav"
            self._make_wav(narr, freq=880, duration=3.0)
            out = tmp / "mixed.mp4"
            muse_worker._mix_narration(clip, narr, 0.35, out)
            self.assertTrue(out.exists())
            info = muse_worker._probe_video_info(out)
            self.assertIsNotNone(info)
            assert info is not None
            self.assertAlmostEqual(info["duration"], 6.0, delta=0.3)
            self.assertTrue(info["has_audio"])
            # The mixed track really contains the 880 Hz narration
            # (absent from the original 440 Hz-only clip) and the
            # original 440 Hz is quieter than in the source.
            mixed = self._decode_audio_mono(out)
            mags = self._freq_magnitudes(mixed, [440, 880])
            orig = self._decode_audio_mono(clip)
            orig_mags = self._freq_magnitudes(orig, [440, 880])
            self.assertGreater(mags[880], orig_mags[880] * 10)
            self.assertLess(mags[440], orig_mags[440])

    def test_replace_line_audio_mutes_only_the_span(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "clip.mp4"
            self._make_video(clip, duration=6, freq=440)
            repl = tmp / "repl.wav"
            self._make_wav(repl, freq=880, duration=2.0)
            out = tmp / "replaced.mp4"
            muse_worker._replace_line_audio(clip, repl, 2.0, 4.0, out)
            info = muse_worker._probe_video_info(out)
            self.assertIsNotNone(info)
            assert info is not None
            self.assertAlmostEqual(info["duration"], 6.0, delta=0.3)
            # The replacement (880 Hz) is present; the original
            # (440 Hz) is muted inside 2–4s but still there outside.
            samples = self._decode_audio_mono(out)
            rate = 16000
            inside = samples[int(2.5 * rate):int(3.5 * rate)]
            outside = samples[int(0.5 * rate):int(1.5 * rate)]
            in_mags = self._freq_magnitudes(inside, [440, 880])
            out_mags = self._freq_magnitudes(outside, [440, 880])
            self.assertGreater(in_mags[880], in_mags[440])
            self.assertGreater(out_mags[440], out_mags[880])

    # -- dubbing ------------------------------------------------------

    def test_dub_text_uses_mymemory_then_gemini_fallback(self):
        segments = [self._seg(0.0, 5.0, "Hello world this is a test")]
        clip = {"start": 0.0, "end": 5.0, "text": "Hello world this is a test"}
        with mock.patch.object(
                muse_worker, "_mymemory_translate",
                return_value="Hola mundo esto es una prueba") as mm:
            text, reason = muse_worker._dub_text_for_clip(
                segments, clip, "es", "english")
        self.assertIsNone(reason)
        self.assertEqual(text, "Hola mundo esto es una prueba")
        mm.assert_called_once()
        # MyMemory fails everywhere -> Gemini fallback.
        with mock.patch.object(
                muse_worker, "_mymemory_translate", return_value=None), \
            mock.patch.object(
                muse_worker, "_gemini_translate",
                return_value=("Bonjour le monde", None)):
            text, reason = muse_worker._dub_text_for_clip(
                segments, clip, "fr", "english")
        self.assertIsNone(reason)
        self.assertEqual(text, "Bonjour le monde")
        # Both fail -> honest None + reason, never a guessed translation.
        with mock.patch.object(
                muse_worker, "_mymemory_translate", return_value=None), \
            mock.patch.object(
                muse_worker, "_gemini_translate", return_value=(None, "down")):
            text, reason = muse_worker._dub_text_for_clip(
                segments, clip, "es", "english")
        self.assertIsNone(text)
        self.assertIn("failed", reason or "")
        self.assertIn("original audio kept", reason or "")

    def test_mymemory_url_override_honoured_by_translate(self):
        # MYMEMORY_API_URL (same mock pattern as GEMINI_API_URL /
        # VOICE_CLONE_API_URL): the translate call goes to the
        # override base, so the dubbing transport is provable against
        # a local server when the real MyMemory quota is exhausted.
        import http.server
        import threading

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802 - stdlib name
                import json as _json
                body = _json.dumps({
                    "responseData": {"translatedText":
                                     "Welcome to the channel"},
                    "responseStatus": 200}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):  # noqa: D102 - silence
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            base = f"http://127.0.0.1:{server.server_address[1]}/get"
            with mock.patch.object(muse_worker, "MYMEMORY_URL", base):
                got = muse_worker._mymemory_translate(
                    "Bienvenidos a la canal", "es", "en")
            self.assertEqual(got, "Welcome to the channel")
        finally:
            server.shutdown()
            server.server_close()

    def test_apply_batch22_dubbing_flow_replaces_spoken_audio(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip_path = tmp / "clip.mp4"
            self._make_video(clip_path, duration=6, freq=440)
            clip = {"start": 0.0, "end": 6.0,
                    "text": "Hello world this is a test"}
            segments = [self._seg(0.0, 6.0, "Hello world this is a test")]
            settings = {"dubbing": True, "dubbing_language": "es",
                        "captions_language": "english",
                        "voiceover": False, "voice_clone_id": None,
                        "background_removal": False}
            narr_wav = tmp / "dub.wav"
            self._make_wav(narr_wav, freq=880, duration=4.0)

            def fake_tts(text, voice, language, out_path, _post=None):
                self.assertEqual(language, "es")
                return {"path": narr_wav, "reason": None, "voice": "Kore"}

            ctx = {"job_dir": tmp, "tts_cache": {}, "dub_cache": {},
                   "clone_audio": None, "clone_ctx": None}
            with mock.patch.object(
                    muse_worker, "_mymemory_translate",
                    return_value="Hola mundo esto es una prueba"), \
                mock.patch.object(muse_worker, "synthesize_tts",
                                  side_effect=fake_tts):
                new_path, stats = muse_worker._apply_batch22_for_clip(
                    ctx, tmp, clip_path, clip, settings, segments,
                    muse_worker.probe_summary(clip_path))
            self.assertTrue(stats["dubbing"]["applied"])
            self.assertEqual(stats["dubbing"]["language"], "Spanish")
            self.assertIsNotNone(new_path)
            assert new_path is not None
            info = muse_worker._probe_video_info(new_path)
            self.assertIsNotNone(info)
            assert info is not None
            self.assertAlmostEqual(info["duration"], 6.0, delta=0.3)
            # The dubbed voice (880 Hz) dominates; the original
            # (440 Hz) is ducked hard underneath.
            mags = self._freq_magnitudes(
                self._decode_audio_mono(new_path), [440, 880])
            self.assertGreater(mags[880], mags[440] * 2)

    def test_apply_batch22_voiceover_flow_uses_hook_when_no_text(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip_path = tmp / "clip.mp4"
            self._make_video(clip_path, duration=6, freq=440)
            clip = {"start": 0.0, "end": 6.0, "text": "Hello world",
                    "_ai_rewrite": {"hook": "Watch this trick now"}}
            segments = [self._seg(0.0, 6.0, "Hello world")]
            settings = {"voiceover": True, "voiceover_text": None,
                        "voiceover_voice": "Puck", "dubbing": False,
                        "voice_clone_id": None, "background_removal": False}
            narr_wav = tmp / "vo.wav"
            self._make_wav(narr_wav, freq=880, duration=3.0)
            seen = {}

            def fake_tts(text, voice, language, out_path, _post=None):
                seen["text"] = text
                seen["voice"] = voice
                return {"path": narr_wav, "reason": None, "voice": voice}

            ctx = {"job_dir": tmp, "tts_cache": {}, "dub_cache": {},
                   "clone_audio": None, "clone_ctx": None}
            with mock.patch.object(muse_worker, "synthesize_tts",
                                  side_effect=fake_tts):
                new_path, stats = muse_worker._apply_batch22_for_clip(
                    ctx, tmp, clip_path, clip, settings, segments,
                    muse_worker.probe_summary(clip_path))
            # No voiceover_text -> the clip's AI hook is narrated.
            self.assertEqual(seen["text"], "Watch this trick now")
            self.assertEqual(seen["voice"], "Puck")
            self.assertTrue(stats["voiceover"]["applied"])
            self.assertEqual(stats["voiceover"]["voice"], "Puck")
            self.assertIsNotNone(new_path)

    # -- voice clone / overdub ----------------------------------------

    def test_voice_clone_context_env_first_then_endpoint(self):
        api = FakeApi({"id": 7})

        with mock.patch.dict(os.environ,
                             {"VOICE_CLONE_API_KEY": "env-key-123"}):
            ctx = muse_worker._voice_clone_context(api, {"id": 7})
        self.assertEqual(ctx["key"], "env-key-123")
        self.assertIsNone(ctx["reason"])

        class KeyApi(FakeApi):
            def get_voice_clone_key(self, job_id):
                return True, "saved-key-456"

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("VOICE_CLONE_API_KEY", None)
            ctx = muse_worker._voice_clone_context(KeyApi({"id": 7}), {"id": 7})
        self.assertEqual(ctx["key"], "saved-key-456")

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("VOICE_CLONE_API_KEY", None)
            ctx = muse_worker._voice_clone_context(api, {"id": 7})
        self.assertIsNone(ctx["key"])
        self.assertIn("no voice-clone key", ctx["reason"] or "")

    def test_synthesize_cloned_voice_via_mock_provider(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            mp3_path = tmp / "sample.mp3"
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi", "-i", "sine=frequency=660:duration=2",
                   "-c:a", "libmp3lame", "-b:a", "128k", str(mp3_path)]
            proc = subprocess.run(cmd, capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            mp3_bytes = mp3_path.read_bytes()
            seen = {}

            class Handler(http.server.BaseHTTPRequestHandler):
                def do_POST(self):  # noqa: N802 - stdlib name
                    seen["path"] = self.path
                    seen["key"] = self.headers.get("xi-api-key")
                    length = int(self.headers.get("Content-Length") or 0)
                    body = self.rfile.read(length)
                    seen["body"] = json.loads(body.decode())
                    self.send_response(200)
                    self.send_header("Content-Type", "audio/mpeg")
                    self.send_header("Content-Length", str(len(mp3_bytes)))
                    self.end_headers()
                    self.wfile.write(mp3_bytes)

                def log_message(self, *args):  # noqa: D102 - silence
                    pass

            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                base = f"http://127.0.0.1:{server.server_address[1]}"
                ctx = {"key": "mock-provider-key", "reason": None,
                       "base_url": base}
                result = muse_worker.synthesize_cloned_voice(
                    "Say it again clearly", "voice-xyz", ctx,
                    tmp / "overdub.mp3")
                self.assertIsNone(result["reason"])
                self.assertTrue(result["path"].exists())
                self.assertEqual(result["path"].read_bytes(), mp3_bytes)
                self.assertTrue(seen["path"].endswith(
                    "/v1/text-to-speech/voice-xyz"))
                self.assertEqual(seen["key"], "mock-provider-key")
                self.assertEqual(seen["body"]["text"], "Say it again clearly")
                self.assertEqual(seen["body"]["model_id"],
                                 "eleven_multilingual_v2")
            finally:
                server.shutdown()
                server.server_close()

    def test_synthesize_cloned_voice_no_key_is_honest_skip(self):
        with tempfile.TemporaryDirectory() as d:
            ctx = {"key": None,
                   "reason": "no voice-clone key configured — save one on the Voices page",
                   "base_url": "http://127.0.0.1:9"}
            result = muse_worker.synthesize_cloned_voice(
                "Say it again", "voice-xyz", ctx, Path(d) / "o.mp3")
            self.assertIsNone(result["path"])
            self.assertIn("no voice-clone key", result["reason"])
            self.assertFalse((Path(d) / "o.mp3").exists())

    def test_apply_batch22_overdub_flow_replaces_opening_line(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip_path = tmp / "clip.mp4"
            self._make_video(clip_path, duration=6, freq=440)
            clip = {"start": 0.0, "end": 6.0, "text": "Hello world today"}
            segments = [self._seg(0.0, 3.0, "Hello world today"),
                        self._seg(3.0, 6.0, "And now the next part")]
            settings = {"voice_clone_id": "voice-xyz",
                        "overdub_text": "Hello world fixed",
                        "voiceover": False, "dubbing": False,
                        "background_removal": False}
            clone_mp3 = tmp / "clone.mp3"
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi", "-i", "sine=frequency=880:duration=3",
                   "-c:a", "libmp3lame", "-b:a", "128k", str(clone_mp3)]
            proc = subprocess.run(cmd, capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            ctx = {"job_dir": tmp, "tts_cache": {}, "dub_cache": {},
                   "clone_audio": None,
                   "clone_ctx": {"key": "k", "reason": None,
                                 "base_url": "http://127.0.0.1:9"}}
            with mock.patch.object(
                    muse_worker, "synthesize_cloned_voice",
                    return_value={"path": clone_mp3, "reason": None}):
                new_path, stats = muse_worker._apply_batch22_for_clip(
                    ctx, tmp, clip_path, clip, settings, segments,
                    muse_worker.probe_summary(clip_path))
            self.assertTrue(stats["overdub"]["applied"])
            self.assertIsNotNone(new_path)
            assert new_path is not None
            info = muse_worker._probe_video_info(new_path)
            self.assertIsNotNone(info)
            assert info is not None
            self.assertAlmostEqual(info["duration"], 6.0, delta=0.3)

    # -- background removal -------------------------------------------

    def _fake_cutout(self, pil_image):
        """A deterministic stand-in for rembg: a red disc in the
        centre is the subject, everything else transparent."""
        from PIL import Image, ImageDraw
        width, height = pil_image.size
        mask = Image.new("L", (width, height), 0)
        draw = ImageDraw.Draw(mask)
        draw.ellipse([width * 0.35, height * 0.2,
                      width * 0.65, height * 0.8], fill=255)
        out = Image.new("RGBA", (width, height), (255, 0, 0, 255))
        out.putalpha(mask)
        return out

    def test_background_removal_solid_mode_replaces_background(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip_path = tmp / "clip.mp4"
            self._make_video(clip_path, duration=4, colour="green",
                             size="320x240")
            info = muse_worker.probe_summary(clip_path)
            settings = {"background_removal": True,
                        "background_mode": "solid",
                        "background_color": "#05050f"}
            with mock.patch.object(muse_worker, "_rembg_remove_image",
                                  side_effect=self._fake_cutout):
                new_path, stats = muse_worker._apply_background_removal(
                    clip_path, settings, tmp, info)
            self.assertTrue(stats["applied"], stats)
            self.assertEqual(stats["mode"], "solid")
            self.assertGreater(stats["seconds_added"], 0)
            self.assertIsNotNone(new_path)
            assert new_path is not None
            new_info = muse_worker._probe_video_info(new_path)
            self.assertIsNotNone(new_info)
            assert new_info is not None
            self.assertAlmostEqual(new_info["duration"], 4.0, delta=0.3)
            self.assertEqual((new_info["width"], new_info["height"]),
                             (320, 240))
            # The green background is gone: the frame is mostly the
            # near-black solid colour + the red subject disc.
            mean = self._frame_mean_rgb(new_path, 2.0)
            self.assertLess(mean[1], 40)  # green channel collapsed
            self.assertGreater(mean[0], 10)  # red subject present

    def test_background_removal_blur_mode_keeps_subject_blurs_rest(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip_path = tmp / "clip.mp4"
            self._make_video(clip_path, duration=4, colour="blue",
                             size="320x240")
            info = muse_worker.probe_summary(clip_path)
            settings = {"background_removal": True,
                        "background_mode": "blur"}
            with mock.patch.object(muse_worker, "_rembg_remove_image",
                                  side_effect=self._fake_cutout):
                new_path, stats = muse_worker._apply_background_removal(
                    clip_path, settings, tmp, info)
            self.assertTrue(stats["applied"], stats)
            self.assertEqual(stats["mode"], "blur")
            self.assertIsNotNone(new_path)
            assert new_path is not None
            new_info = muse_worker._probe_video_info(new_path)
            self.assertIsNotNone(new_info)
            assert new_info is not None
            self.assertAlmostEqual(new_info["duration"], 4.0, delta=0.3)
            # Blurred blue background survives + red subject disc.
            mean = self._frame_mean_rgb(new_path, 2.0)
            self.assertGreater(mean[2], 100)  # blue background kept
            self.assertGreater(mean[0], 10)  # red subject present

    def test_background_removal_vfr_clip_keeps_duration(self):
        """Regression (Batch 22 proof job 134): rendered clips are
        VFR-ish — nominal 30 fps but an average of ~25.9 — so an
        unpinned frame extraction yields 450 frames for a 15 s clip
        and the re-encode at the average rate stretches it to
        17.4 s, which the duration check then (correctly) rejects
        as 'drifted'. Extraction and re-encode must agree."""
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip_path = tmp / "clip.mp4"
            # A 30 fps source with every 7th frame dropped (original
            # timestamps kept): nominal rate stays 30, the average
            # drops to ~25.7 — the production clip's shape.
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi",
                   "-i", "testsrc=duration=5:size=320x240:rate=30",
                   "-vf", "select='not(eq(mod(n,7),0))'",
                   "-vsync", "vfr", "-c:v", "libx264",
                   "-pix_fmt", "yuv420p", str(clip_path)]
            proc = subprocess.run(cmd, capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            info = muse_worker.probe_summary(clip_path)
            self.assertAlmostEqual(info["fps"], 25.7, delta=0.5)
            settings = {"background_removal": True,
                        "background_mode": "solid",
                        "background_color": "#05050f"}
            with mock.patch.object(muse_worker, "_rembg_remove_image",
                                  side_effect=self._fake_cutout):
                new_path, stats = muse_worker._apply_background_removal(
                    clip_path, settings, tmp, info)
            self.assertTrue(stats["applied"], stats)
            self.assertIsNotNone(new_path)
            assert new_path is not None
            new_info = muse_worker._probe_video_info(new_path)
            self.assertIsNotNone(new_info)
            assert new_info is not None
            self.assertAlmostEqual(new_info["duration"], 5.0, delta=0.3)

    def test_background_removal_real_model_cutout(self):
        """Real rembg (u2netp) on a synthetic person-like shape:
        runs only when the model is already cached locally (the
        proof job downloads it first) — a cold download would make
        the suite slow and flaky."""
        model_path = Path.home() / ".rembg" / "models" / "u2netp" / "u2netp.onnx"
        if not model_path.exists():
            self.skipTest("u2netp model not cached yet")
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            # A high-contrast "person": dark disc on a light field.
            clip_path = tmp / "clip.mp4"
            cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
                   "-f", "lavfi", "-i",
                   "color=c=white:s=320x240:d=3:r=30",
                   "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
                   "-vf", "drawbox=x=110:y=40:w=100:h=160:color=black:t=fill",
                   "-c:v", "libx264", "-pix_fmt", "yuv420p",
                   "-c:a", "aac", "-shortest", str(clip_path)]
            proc = subprocess.run(cmd, capture_output=True, text=True,
                                  timeout=120)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            info = muse_worker.probe_summary(clip_path)
            settings = {"background_removal": True,
                        "background_mode": "solid",
                        "background_color": "#0000ff"}
            new_path, stats = muse_worker._apply_background_removal(
                clip_path, settings, tmp, info)
            self.assertTrue(stats["applied"], stats)
            self.assertIsNotNone(new_path)

    # -- campaign-strict guard ----------------------------------------

    def _campaign_settings(self, brief, **overrides):
        base = {"job_type": "campaign", "campaign_brief": brief,
                "voiceover": True, "voiceover_text": "Narrate this.",
                "voice_clone_id": "voice-xyz", "overdub_text": "Fixed line.",
                "dubbing": True, "dubbing_language": "es",
                "background_removal": True, "background_mode": "blur",
                "ai_hook_rewrite": False, "b_roll": False,
                "pattern_interrupts": False, "loop_perfect": False,
                "dynamic_headline": False, "emotion_emphasis": False,
                "scroll_stopper": False, "sfx": "none"}
        base.update(overrides)
        return base

    def test_campaign_guard_skips_all_four_batch22_features(self):
        guarded, skipped = muse_worker.apply_campaign_guard(
            self._campaign_settings("Make a clean 30s video. No extras."))
        for key in ("voiceover", "dubbing", "background_removal"):
            self.assertFalse(guarded[key], key)
        self.assertIsNone(guarded["voice_clone_id"])
        self.assertIsNone(guarded["overdub_text"])
        for label in ("voiceover", "dubbing", "background removal",
                      "voice clone / overdub"):
            self.assertIn(label, skipped)
        # A self job (no brief) is untouched.
        guarded2, skipped2 = muse_worker.apply_campaign_guard(
            {"job_type": "myself", "voiceover": True, "dubbing": True,
             "background_removal": True, "voice_clone_id": "voice-xyz",
             "overdub_text": "Fixed line."})
        self.assertTrue(guarded2["voiceover"])
        self.assertTrue(guarded2["dubbing"])
        self.assertTrue(guarded2["background_removal"])
        self.assertEqual(guarded2["voice_clone_id"], "voice-xyz")
        self.assertEqual(skipped2, [])

    def test_campaign_guard_keeps_features_the_brief_asks_for(self):
        guarded, skipped = muse_worker.apply_campaign_guard(
            self._campaign_settings(
                "Please add a voiceover narration and dub the video "
                "in Spanish. Remove the background too."))
        self.assertTrue(guarded["voiceover"])
        self.assertTrue(guarded["dubbing"])
        self.assertTrue(guarded["background_removal"])
        for label in ("voiceover", "dubbing", "background removal"):
            self.assertNotIn(label, skipped)
        # The overdub was NOT asked for, so it is still skipped.
        self.assertIsNone(guarded["voice_clone_id"])
        self.assertIn("voice clone / overdub", skipped)

    def test_campaign_guard_negation_does_not_count_as_asking(self):
        guarded, skipped = muse_worker.apply_campaign_guard(
            self._campaign_settings(
                "No voiceover please. Do not dub this. "
                "Without background removal."))
        self.assertFalse(guarded["voiceover"])
        self.assertFalse(guarded["dubbing"])
        self.assertFalse(guarded["background_removal"])
        for label in ("voiceover", "dubbing", "background removal"):
            self.assertIn(label, skipped)

    def test_campaign_guard_overdub_kept_when_brief_asks(self):
        guarded, skipped = muse_worker.apply_campaign_guard(
            self._campaign_settings(
                "Fix the opening line with an overdub in my own voice."))
        self.assertEqual(guarded["voice_clone_id"], "voice-xyz")
        self.assertEqual(guarded["overdub_text"], "Fixed line.")
        self.assertNotIn("voice clone / overdub", skipped)

    # -- Ready note ----------------------------------------------------

    def test_process_job_note_voiceover_skip_is_honest(self):
        """No Gemini key -> the voiceover line names the skip, in
        the lead, instead of claiming narration."""
        job = {"id": 97, "state": "queued", "stale": False,
               "settings": _settings(
                   clip_count=1, duration_seconds=20,
                   voiceover=True, voiceover_text="Welcome back.")}
        api = FakeApi(job)
        with mock.patch.object(muse_worker, "load_gemini_key",
                               return_value=""):
            Batch21Tests._run_process_job_note(self, job, api)
        ready = [s for s in api.statuses if s["status"] == "Ready"]
        self.assertEqual(len(ready), 1)
        note = ready[0].get("note") or ""
        self.assertIn("Voiceover:", note[:600])
        self.assertIn("no Gemini API key", note[:600])

    def test_process_job_note_batch22_applied_lines_lead(self):
        """Applied Batch 22 outcomes are lead lines (they must
        survive the 1000-char truncation)."""
        job = {"id": 97, "state": "queued", "stale": False,
               "settings": _settings(
                   clip_count=1, duration_seconds=20,
                   voiceover=True, dubbing=True, dubbing_language="es",
                   background_removal=True, background_mode="solid",
                   background_color="#05050f")}
        api = FakeApi(job)

        def fake_apply_b22(ctx, job_dir, clip_path, clip, settings,
                           segments, info):
            clip["_batch22"] = {
                "voiceover": {"applied": True, "reason": None,
                              "voice": "Kore"},
                "dubbing": {"applied": True, "reason": None,
                            "language": "Spanish"},
                "overdub": {"applied": False, "reason": None},
                "background_removal": {"applied": False, "reason": None,
                                       "mode": None, "seconds_added": 0.0},
            }
            return None, clip["_batch22"]

        def fake_bg(clip_path, settings, job_dir, info):
            return None, {"applied": True, "reason": None, "mode": "solid",
                          "seconds_added": 12.0}

        with mock.patch.object(muse_worker, "_apply_batch22_for_clip",
                               side_effect=fake_apply_b22), \
            mock.patch.object(muse_worker, "_apply_background_removal",
                              side_effect=fake_bg):
            Batch21Tests._run_process_job_note(self, job, api)
        ready = [s for s in api.statuses if s["status"] == "Ready"]
        self.assertEqual(len(ready), 1)
        note = ready[0].get("note") or ""
        self.assertIn(
            "Voiceover: narration mixed over 1 of 1 clip(s) "
            "(Gemini TTS, voice Kore, original ducked).", note[:600])
        self.assertIn(
            "Dubbing: Spanish audio replaced the original on 1 of 1 "
            "clip(s) (original ducked to 8% underneath).", note[:600])
        self.assertIn(
            "Background removal: subject cut out over solid background "
            "on 1 of 1 clip(s) (480p, ~12s extra per clip).", note[:600])


class Batch23Tests(unittest.TestCase):
    """Batch 23 (2026-11-30): 4K export, AI upscaling (honest
    no-op), faceless video generation, eye-contact / gaze scoring,
    AI avatars (plumbing + honest skip), server capabilities.
    The 4K sizing + tier cap are pure math; gaze is proven on
    synthetic eye images + a faceless clip; the faceless build runs
    end to end against the local mock Pexels (Batch 22 pattern) +
    a fake TTS transport; the campaign guard pins the skip table
    (4K stays, the creative extras skip); the Ready note pins the
    honest lines."""

    # -- helpers -----------------------------------------------------

    def _make_video(self, path, duration=6, colour="green", freq=440,
                    size="320x240"):
        """A tiny synthetic clip (same helper shape as Batch22's)."""
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error",
               "-f", "lavfi", "-i",
               f"color=c={colour}:s={size}:d={duration}:r=30",
               "-f", "lavfi", "-i", f"sine=frequency={freq}:duration={duration}",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-shortest", str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(Path(path).exists())

    def _make_wav(self, path, freq=880, duration=3.0, rate=24000):
        """A real sine WAV via the stdlib wave module."""
        import math as _math
        import struct as _struct
        import wave as _wave
        n = int(rate * duration)
        with _wave.open(str(path), "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(rate)
            frames = b"".join(
                _struct.pack("<h", int(12000 * _math.sin(
                    2 * _math.pi * freq * i / rate)))
                for i in range(n))
            wav.writeframes(frames)

    def _decode_audio_mono(self, video):
        """Decode a clip's audio to 16 kHz mono s16le samples."""
        if _np_for_tests is None:
            self.skipTest("numpy not available (venv-only)")
        cmd = [muse_worker.FFMPEG, "-y", "-v", "error", "-i", str(video),
               "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"]
        proc = subprocess.run(cmd, capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return _np_for_tests.frombuffer(proc.stdout, dtype=_np_for_tests.int16)

    def _freq_magnitudes(self, samples, freqs):
        """Magnitude of each frequency in a mono sample array (rFFT)."""
        import numpy as _np
        spec = _np.abs(_np.fft.rfft(samples.astype(float)))
        rate = 16000
        out = {}
        for freq in freqs:
            idx = int(round(freq * len(samples) / rate))
            out[freq] = float(spec[max(0, idx - 2):idx + 3].max())
        return out

    def _start_mock_pexels(self, stock_bytes):
        """A local Pexels stand-in (Batch 22 shape): /videos/search
        returns one video whose file link points back at this
        server's /stock.mp4."""
        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802 - stdlib name
                if self.path.startswith("/videos/search"):
                    link = (f"http://127.0.0.1:{self.server.server_port}"
                            f"/stock.mp4")
                    payload = {"total_results": 1, "videos": [{
                        "id": 123,
                        "url": "https://www.pexels.com/video/test-123/",
                        "video_files": [
                            {"id": 1, "quality": "hd",
                             "file_type": "video/mp4",
                             "width": 720, "height": 1280, "link": link},
                        ]}]}
                    body = json.dumps(payload).encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                elif self.path == "/stock.mp4":
                    body = self.server.stock_bytes
                    self.send_response(200)
                    self.send_header("Content-Type", "video/mp4")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                else:
                    self.send_response(404)
                    self.end_headers()

            def log_message(self, *args):  # noqa: D102 - silence
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.stock_bytes = stock_bytes
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    # -- 4K export: sizing + tier cap -------------------------------

    def test_4k_target_sizes_are_aspect_correct(self):
        self.assertEqual(
            muse_worker.capped_target_size("9:16", 2160), (2160, 3840))
        self.assertEqual(
            muse_worker.capped_target_size("16:9", 2160), (3840, 2160))
        self.assertEqual(
            muse_worker.capped_target_size("1:1", 2160), (2160, 2160))
        self.assertEqual(
            muse_worker.capped_target_size("4:5", 2160), (2160, 2700))

    def test_lower_tiers_unchanged_by_4k(self):
        # A missing cap still renders the old 1080p target — an old
        # job without the setting is byte-identical to before.
        self.assertEqual(
            muse_worker.capped_target_size("9:16", None), (1080, 1920))
        self.assertEqual(
            muse_worker.capped_target_size("9:16", 1080), (1080, 1920))
        self.assertEqual(
            muse_worker.capped_target_size("9:16", 720), (720, 1280))
        self.assertEqual(
            muse_worker.capped_target_size("16:9", 720), (1280, 720))

    def test_4k_bitrate_ceiling_rises(self):
        self.assertEqual(muse_worker.export_maxrate(2160),
                         ("32000k", "64000k"))
        self.assertEqual(muse_worker.export_maxrate(1080),
                         ("16000k", "32000k"))
        self.assertEqual(muse_worker.export_maxrate(720),
                         ("8000k", "16000k"))

    def test_full_target_distinguishes_4k_from_capped(self):
        # A 2160p render is NOT "capped" just because it is bigger
        # than the old 1080p target.
        self.assertEqual(muse_worker.full_target_size("9:16", 2160),
                         (2160, 3840))
        self.assertEqual(muse_worker.full_target_size("9:16", 1080),
                         (1080, 1920))
        self.assertEqual(
            muse_worker.capped_target_size("9:16", 2160),
            muse_worker.full_target_size("9:16", 2160))

    def test_4k_gate_passes_through_when_enabled(self):
        settings = {"max_export_height": 2160,
                    "export_resolution": "2160p"}
        with mock.patch.dict(os.environ,
                             {"CLIPPER_EXPORT_4K_ENABLED": "1"}):
            gated, note = muse_worker.apply_export_4k_gate(settings)
        self.assertEqual(gated["max_export_height"], 2160)
        self.assertIsNone(note)

    def test_4k_gate_clamps_to_1080p_by_default(self):
        # Default is OFF (Batch 23 proof: the 2160p pipeline OOMs
        # on this CPU-only box) — a 4K request clamps with a note
        # unless the server explicitly opts in.
        with mock.patch.dict(os.environ):
            os.environ.pop("CLIPPER_EXPORT_4K_ENABLED", None)
            gated, note = muse_worker.apply_export_4k_gate(
                {"max_export_height": 2160, "export_resolution": "2160p",
                 "export_quality": "2160p"})
        self.assertEqual(gated["max_export_height"], 1080)
        self.assertEqual(gated["export_resolution"], "1080p")
        self.assertIn("disabled on this server", note)

    def test_4k_gate_clamps_to_1080p_when_disabled(self):
        with mock.patch.dict(os.environ,
                             {"CLIPPER_EXPORT_4K_ENABLED": "false"}):
            gated, note = muse_worker.apply_export_4k_gate(
                {"max_export_height": 2160, "export_resolution": "2160p",
                 "export_quality": "2160p"})
        self.assertEqual(gated["max_export_height"], 1080)
        self.assertEqual(gated["export_resolution"], "1080p")
        self.assertEqual(gated["export_quality"], "1080p")
        self.assertIn("disabled on this server", note)

    def test_4k_gate_leaves_non_4k_alone_when_disabled(self):
        with mock.patch.dict(os.environ,
                             {"CLIPPER_EXPORT_4K_ENABLED": "false"}):
            gated, note = muse_worker.apply_export_4k_gate(
                {"max_export_height": 720})
        self.assertEqual(gated["max_export_height"], 720)
        self.assertIsNone(note)

    # -- AI upscaling: honest no-op ---------------------------------

    def test_ai_upscale_note_only_when_on(self):
        self.assertEqual(
            muse_worker.ai_upscale_note({"ai_upscale": True}),
            "AI upscaling unavailable on this server — needs GPU/VPS.")
        self.assertIsNone(muse_worker.ai_upscale_note({"ai_upscale": False}))
        self.assertIsNone(muse_worker.ai_upscale_note({}))

    # -- Gaze scoring: math + synthetic eyes + no-face clip ---------

    def test_gaze_score_math(self):
        self.assertEqual(
            muse_worker.gaze_score_from_offsets([0.0, 0.1]), 100)
        self.assertEqual(
            muse_worker.gaze_score_from_offsets([0.25]), 100)
        self.assertEqual(
            muse_worker.gaze_score_from_offsets([0.5]), 50)
        self.assertEqual(
            muse_worker.gaze_score_from_offsets([0.75]), 0)
        self.assertEqual(
            muse_worker.gaze_score_from_offsets([1.0]), 0)
        self.assertIsNone(muse_worker.gaze_score_from_offsets([]))

    def test_pupil_offset_on_synthetic_eyes(self):
        try:
            import cv2 as _cv2
            import numpy as _np
        except ImportError:
            self.skipTest("OpenCV not available (venv-only)")
        def eye_with_pupil(cx):
            img = _np.full((30, 60), 255, dtype=_np.uint8)
            _cv2.circle(img, (cx, 15), 6, 0, -1)
            return img
        centre = muse_worker.pupil_offset_in_eye(eye_with_pupil(30))
        self.assertIsNotNone(centre)
        assert centre is not None
        self.assertAlmostEqual(centre, 0.0, delta=0.1)
        left = muse_worker.pupil_offset_in_eye(eye_with_pupil(12))
        self.assertIsNotNone(left)
        assert left is not None
        self.assertLess(left, -0.4)
        right = muse_worker.pupil_offset_in_eye(eye_with_pupil(48))
        self.assertIsNotNone(right)
        assert right is not None
        self.assertGreater(right, 0.4)

    def test_gaze_score_for_clip_with_no_face_is_none_not_zero(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            clip = tmp / "noface.mp4"
            self._make_video(clip, duration=6, colour="green")
            result = muse_worker.gaze_score_for_clip(clip, 0.0, 5.0, tmp)
        self.assertIsNone(result["score"])
        self.assertEqual(result["faces"], 0)
        self.assertGreater(result["samples"], 0)
        self.assertIn("no face", result["reason"] or "")

    # -- Campaign guard: Batch 23 extras -----------------------------

    def test_campaign_guard_skips_batch23_extras_but_keeps_4k(self):
        settings, skipped = muse_worker.apply_campaign_guard({
            "campaign_brief": "Make a clip about cats.",
            "ai_upscale": True, "faceless": True, "eye_contact": True,
            "avatar_id": "7", "export_resolution": "2160p",
            "max_export_height": 2160,
        })
        self.assertFalse(settings["ai_upscale"])
        self.assertFalse(settings["faceless"])
        self.assertFalse(settings["eye_contact"])
        self.assertIsNone(settings["avatar_id"])
        for label in ("AI upscaling", "faceless video generation",
                      "eye-contact correction", "AI avatar"):
            self.assertIn(label, skipped)
        # 4K is neutral quality, not a creative extra — it stays.
        self.assertEqual(settings["export_resolution"], "2160p")
        self.assertEqual(settings["max_export_height"], 2160)

    def test_campaign_guard_keeps_extras_the_brief_asks_for(self):
        settings, skipped = muse_worker.apply_campaign_guard({
            "campaign_brief": "Make a faceless video with an avatar, "
                              "upscale it, and fix eye contact.",
            "faceless": True, "avatar_id": "7", "ai_upscale": True,
            "eye_contact": True,
        })
        self.assertTrue(settings["faceless"])
        self.assertEqual(settings["avatar_id"], "7")
        self.assertTrue(settings["ai_upscale"])
        self.assertTrue(settings["eye_contact"])
        for label in ("faceless video generation", "AI avatar",
                      "AI upscaling", "eye-contact correction"):
            self.assertNotIn(label, skipped)

    def test_campaign_guard_leaves_self_jobs_alone(self):
        settings, skipped = muse_worker.apply_campaign_guard({
            "ai_upscale": True, "faceless": True, "eye_contact": True,
            "avatar_id": "7",
        })
        self.assertTrue(settings["ai_upscale"])
        self.assertTrue(settings["faceless"])
        self.assertTrue(settings["eye_contact"])
        self.assertEqual(settings["avatar_id"], "7")
        self.assertEqual(skipped, [])

    # -- Avatars: honest skip ----------------------------------------

    def test_avatar_note_no_key(self):
        note = muse_worker.avatar_note_for_job(
            {"avatar_id": "3"},
            {"avatar": {"name": "Host", "provider": "heygen"},
             "configured": False, "reason": "no avatar provider key configured"})
        self.assertIn("skipped — no avatar provider key configured", note)

    def test_avatar_note_missing_avatar(self):
        note = muse_worker.avatar_note_for_job(
            {"avatar_id": "3"},
            {"avatar": None, "configured": False, "reason": None})
        self.assertIn("not found", note)

    def test_avatar_note_configured_but_not_implemented(self):
        note = muse_worker.avatar_note_for_job(
            {"avatar_id": "3"},
            {"avatar": {"name": "Host", "provider": "heygen"},
             "configured": True, "reason": None})
        self.assertIn("not implemented yet", note)
        self.assertIn("without a presenter", note)

    def test_avatar_note_none_when_no_avatar_requested(self):
        self.assertIsNone(muse_worker.avatar_note_for_job({}, None))

    def test_avatar_context_reads_endpoint(self):
        class AvatarApi(FakeApi):
            def get_avatar(self, job_id):
                return {"avatar": {"id": 3, "name": "Host",
                                   "provider": "heygen",
                                   "provider_avatar_id": "h-1"},
                        "configured": True, "api_key": "k"}
        job = {"id": 99, "settings": _settings(avatar_id="3")}
        ctx = muse_worker._avatar_context(AvatarApi(job), job)
        self.assertEqual(ctx["avatar"]["name"], "Host")
        self.assertTrue(ctx["configured"])

    # -- Faceless: keywords, segments, no-key, full build -----------

    def test_faceless_keywords_from_script(self):
        self.assertEqual(
            muse_worker._faceless_keywords(
                "Cats are funny animals in space", None),
            ["animals", "cats"])
        self.assertEqual(
            muse_worker._faceless_keywords("", "Morning coffee routine"),
            ["coffee", "morning"])
        self.assertEqual(
            muse_worker._faceless_keywords("", ""), ["nature"])

    def test_narration_segments_cover_the_clip(self):
        segments = muse_worker._narration_segments(
            "one two three four five six seven eight nine ten eleven",
            0.0, 10.0)
        self.assertEqual(len(segments), 2)
        self.assertEqual(segments[0]["start"], 0.0)
        self.assertEqual(segments[-1]["end"], 10.0)
        self.assertEqual(
            " ".join(s["text"] for s in segments),
            "one two three four five six seven eight nine ten eleven")
        for seg in segments:
            self.assertLessEqual(len(seg["text"].split()), 8)
            self.assertTrue(seg["words"])
        self.assertEqual(muse_worker._narration_segments("", 0.0, 10.0), [])

    def test_faceless_build_without_key_fails_honestly(self):
        job = {"id": 99, "title": "Cats in space",
               "settings": _settings(duration_seconds=10, faceless=True,
                                     faceless_script="Cats in space.")}
        api = FakeApi(job)
        env = {k: v for k, v in os.environ.items()
               if k not in ("PEXELS_API_KEY", "PEXELS_API_URL")}
        with tempfile.TemporaryDirectory() as d:
            with mock.patch.dict(os.environ, env, clear=True):
                with self.assertRaises(RuntimeError) as cm:
                    muse_worker._build_faceless_source(
                        api, job, Path(d), job["settings"])
        self.assertIn("no Pexels key", str(cm.exception))

    def test_faceless_build_end_to_end_via_mock_pexels(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            stock_path = tmp / "stock.mp4"
            self._make_video(stock_path, duration=5, colour="red")
            server = self._start_mock_pexels(stock_path.read_bytes())
            try:
                base = f"http://127.0.0.1:{server.server_address[1]}"
                job = {"id": 99, "title": "Cats in space",
                       "settings": _settings(
                           duration_seconds=10, faceless=True,
                           faceless_script="Cats are funny animals in space.")}
                api = FakeApi(job)

                def fake_tts(text, voice, language, out_path, _post=None):
                    self._make_wav(out_path, freq=880, duration=3.0)
                    return {"path": out_path, "reason": None, "voice": "Kore"}

                with mock.patch.dict(os.environ, {
                        "PEXELS_API_URL": base,
                        "PEXELS_API_KEY": "fake-key"}), \
                    mock.patch.object(muse_worker, "synthesize_tts",
                                      side_effect=fake_tts):
                    result = muse_worker._build_faceless_source(
                        api, job, tmp, job["settings"])
            finally:
                server.shutdown()
            source = result["source"]
            self.assertTrue(source.exists())
            info = muse_worker._probe_video_info(source)
            self.assertIsNotNone(info)
            assert info is not None
            self.assertAlmostEqual(info["duration"], 10.0, delta=0.6)
            self.assertTrue(result["narration"]["applied"])
            self.assertTrue(result["segments"])
            self.assertEqual(result["segments"][0]["start"], 0.0)
            self.assertAlmostEqual(result["segments"][-1]["end"], 10.0,
                                   delta=0.6)
            self.assertIn("Faceless video", result["note"])
            self.assertIn("narration", result["note"])
            # The narration (880 Hz) is really in the mixed audio,
            # louder than the stock bed (440 Hz, ducked to 35%).
            mags = self._freq_magnitudes(
                self._decode_audio_mono(source), [440, 880])
            self.assertGreater(mags[880], mags[440])

    # -- Ready note: Batch 23 honest lines ---------------------------

    def _ready_note(self, api):
        ready = [s for s in api.statuses if s["status"] == "Ready"]
        self.assertEqual(len(ready), 1)
        return ready[0].get("note") or ""

    def test_process_job_note_has_batch23_honest_lines(self):
        job = {"id": 98, "state": "queued", "stale": False,
               "settings": _settings(
                   clip_count=1, duration_seconds=20,
                   ai_upscale=True, eye_contact=True, avatar_id="7",
                   export_resolution="2160p", max_export_height=2160)}
        api = FakeApi(job)
        gaze = {"score": 78, "faces": 8, "samples": 10, "reason": None}
        with mock.patch.object(muse_worker, "gaze_score_for_clip",
                              return_value=gaze):
            Batch21Tests._run_process_job_note(self, job, api)
        note = self._ready_note(api)
        self.assertIn(
            "AI upscaling unavailable on this server — needs GPU/VPS.",
            note)
        self.assertIn(
            "Eye-contact correction requested but unavailable on this "
            "server", note)
        self.assertIn("Avatar '7' not found", note)
        self.assertIn("Eye contact: 78/100 (face in 8 sampled frame(s)).",
                      note)

    def test_process_job_note_4k_disabled_line(self):
        job = {"id": 98, "state": "queued", "stale": False,
               "settings": _settings(
                   clip_count=1, duration_seconds=20,
                   export_resolution="2160p", max_export_height=2160)}
        api = FakeApi(job)
        with mock.patch.dict(os.environ,
                             {"CLIPPER_EXPORT_4K_ENABLED": "false"}):
            Batch21Tests._run_process_job_note(self, job, api)
        note = self._ready_note(api)
        self.assertIn(
            "4K export is disabled on this server — this CPU-only box "
            "ran out of memory on a 2160p render; rendered at 1080p "
            "instead.", note)

    def test_process_job_campaign_note_skips_batch23_extras(self):
        job = {"id": 98, "state": "queued", "stale": False,
               "settings": _settings(
                   clip_count=1, duration_seconds=20,
                   job_type="campaign",
                   campaign_brief="Make a clip about cats.",
                   ai_upscale=True, faceless=True, eye_contact=True,
                   avatar_id="7")}
        api = FakeApi(job)
        Batch21Tests._run_process_job_note(self, job, api)
        note = self._ready_note(api)
        # Batch 25: hook variants join the skipped list (the job's
        # clips had speech, so variants would have existed).
        self.assertIn(
            "AI upscaling, faceless video generation, "
            "eye-contact correction, AI avatar, hook variants skipped.",
            note)
        # The guard turned faceless off, so no faceless build ran
        # and no faceless line appears.
        self.assertNotIn("Faceless video:", note)


class Batch24Tests(unittest.TestCase):
    """Batch 24 (2026-12-01): Reliability + YouTube fix.

    * YouTube links use the android player client (bot-check
      workaround, 360p only) — the exact yt-dlp argv is pinned,
      and the acquire_source note says 360p honestly.
    * Failure classification: transient (429/5xx/timeout/network)
      vs permanent (bot-check, deleted/private/invalid source,
      unknown) — and handle_job_failure auto-retries once only.
    * Concurrency: env wins, API config is the fallback, values
      clamp to 1..4; run_batch claims sequentially then processes
      concurrently (barrier proof) with per-job failure isolation.
    """

    # -- YouTube client ----------------------------------------------

    def test_is_youtube_url(self):
        for url in (
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ",
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com/live/abc123",
            "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
            "https://www.youtube.com/shorts/abc123",
        ):
            self.assertTrue(muse_worker.is_youtube_url(url), url)
        for url in (
            "https://vimeo.com/123456",
            "https://example.com/video.mp4",
            "https://www.tiktok.com/@user/video/123",
            "not a url",
            "",
        ):
            self.assertFalse(muse_worker.is_youtube_url(url), url)

    def test_ytdlp_command_uses_android_client_for_youtube_only(self):
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "source.mp4"
            yt = muse_worker.ytdlp_command(
                "https://www.youtube.com/watch?v=dQw4w9WgXcQ", dest, False)
            self.assertIn("--extractor-args", yt)
            self.assertIn("youtube:player_client=android", yt)
            self.assertEqual(yt[-1], "https://www.youtube.com/watch?v=dQw4w9WgXcQ")
            live = muse_worker.ytdlp_command(
                "https://www.youtube.com/live/abc", dest, True)
            self.assertIn("--live-from-start", live)
            self.assertIn("youtube:player_client=android", live)
            other = muse_worker.ytdlp_command(
                "https://example.com/video.mp4", dest, False)
            self.assertNotIn("--extractor-args", other)
            self.assertNotIn("youtube:player_client=android", other)

    def test_acquire_source_note_states_360p_for_youtube(self):
        with tempfile.TemporaryDirectory() as d:
            job_dir = Path(d)
            dest = job_dir / "source.mp4"
            job = {"id": 201, "source_type": "link",
                   "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                   "settings": {}}
            with mock.patch.object(
                    muse_worker, "download_with_ytdlp",
                    return_value=dest) as dl:
                path, note = muse_worker.acquire_source(None, job, job_dir)
            self.assertEqual(path, dest)
            dl.assert_called_once()
            self.assertIn("360p", note)
            self.assertIn("android player client", note)
            self.assertIn("format 18", note)

    # -- Failure classification ----------------------------------------

    def test_classify_failure_transient(self):
        for reason in (
            "yt-dlp failed for URL: ERROR: HTTP Error 429: Too Many Requests",
            "yt-dlp failed for URL: ERROR: HTTP Error 503: Service Unavailable",
            "download failed: HTTP 502 Bad Gateway",
            "Connection reset by peer",
            "Read timed out after 30s",
            "Temporary failure in name resolution",
            "Network is unreachable",
            "RemoteDisconnected: Remote end closed connection",
            "HTTPSConnectionPool: Max retries exceeded (timeout)",
        ):
            self.assertEqual("transient", muse_worker.classify_failure(reason), reason)

    def test_classify_failure_permanent(self):
        for reason in (
            "yt-dlp failed for URL: ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot",
            "Video unavailable — this video is private",
            "This video has been removed by the uploader",
            "HTTP Error 404: Not Found",
            "Job has no uploaded file and no source_url.",
            "yt-dlp finished but produced no video file.",
            "ffprobe failed: unrecognized file",
            "Validation failed: duration_seconds must be positive",
            "",
            "some error nobody recognises at all",
        ):
            self.assertEqual("permanent", muse_worker.classify_failure(reason), reason)

    def test_handle_job_failure_retries_transient_once(self):
        class _RetryApi:
            def __init__(self):
                self.calls = []
            def auto_retry(self, job_id, reason):
                self.calls.append((job_id, reason))
                return {"id": job_id}

        api = _RetryApi()
        job = {"id": 202, "retry_count": 0}
        self.assertTrue(muse_worker.handle_job_failure(
            api, job, "HTTP 503 Service Unavailable"))
        self.assertEqual([(202, "HTTP 503 Service Unavailable")], api.calls)

    def test_handle_job_failure_never_retries_permanent(self):
        class _RetryApi:
            def __init__(self):
                self.calls = []
            def auto_retry(self, job_id, reason):
                self.calls.append((job_id, reason))
                return {"id": job_id}

        api = _RetryApi()
        job = {"id": 203, "retry_count": 0}
        self.assertFalse(muse_worker.handle_job_failure(
            api, job, "Sign in to confirm you're not a bot"))
        self.assertEqual([], api.calls)

    def test_handle_job_failure_never_retries_twice(self):
        class _RetryApi:
            def __init__(self):
                self.calls = []
            def auto_retry(self, job_id, reason):
                self.calls.append((job_id, reason))
                return {"id": job_id}

        api = _RetryApi()
        job = {"id": 204, "retry_count": 1}
        self.assertFalse(muse_worker.handle_job_failure(
            api, job, "HTTP 503 Service Unavailable"))
        self.assertEqual([], api.calls)

    def test_handle_job_failure_falls_back_to_failed_when_api_refuses(self):
        class _RefusingApi:
            def auto_retry(self, job_id, reason):
                raise RuntimeError("HTTP 422: Auto-retry limit reached")

        api = _RefusingApi()
        job = {"id": 205, "retry_count": 0}
        self.assertFalse(muse_worker.handle_job_failure(
            api, job, "Connection reset by peer"))

    # -- Concurrency ---------------------------------------------------

    def test_resolve_concurrency_env_wins_and_clamps(self):
        with mock.patch.dict(os.environ, {"CLIPPER_WORKER_CONCURRENCY": "3"}):
            self.assertEqual(3, muse_worker.resolve_concurrency())
        with mock.patch.dict(os.environ, {"CLIPPER_WORKER_CONCURRENCY": "99"}):
            self.assertEqual(4, muse_worker.resolve_concurrency())
        with mock.patch.dict(os.environ, {"CLIPPER_WORKER_CONCURRENCY": "0"}):
            self.assertEqual(1, muse_worker.resolve_concurrency())
        with mock.patch.dict(os.environ, {"CLIPPER_WORKER_CONCURRENCY": "banana"}):
            self.assertEqual(1, muse_worker.resolve_concurrency())

    def test_resolve_concurrency_falls_back_to_api_config_then_default(self):
        class _CfgApi:
            def __init__(self, value):
                self.value = value
            def worker_config(self):
                return {"concurrency": self.value}

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("CLIPPER_WORKER_CONCURRENCY", None)
            self.assertEqual(2, muse_worker.resolve_concurrency(_CfgApi(2)))
            self.assertEqual(4, muse_worker.resolve_concurrency(_CfgApi(99)))
            self.assertEqual(1, muse_worker.resolve_concurrency(_CfgApi(0)))
            self.assertEqual(1, muse_worker.resolve_concurrency(None))

        class _BrokenApi:
            def worker_config(self):
                raise RuntimeError("HTTP 500")

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("CLIPPER_WORKER_CONCURRENCY", None)
            self.assertEqual(1, muse_worker.resolve_concurrency(_BrokenApi()))

    def test_run_batch_processes_two_jobs_concurrently(self):
        import threading as _threading
        import time as _time

        jobs = [{"id": 301, "stale": False}, {"id": 302, "stale": False}]

        class _BatchApi:
            key = "test-key"

            def __init__(self, jobs):
                self.by_id = {j["id"]: j for j in jobs}
                self.claims = []

            def list_queued(self):
                return list(self.by_id.values())

            def set_status(self, job_id, status, **kwargs):
                self.claims.append(job_id)
                return {"id": job_id, "status": status}

            def get_job(self, job_id):
                return dict(self.by_id[job_id])

        api = _BatchApi(jobs)
        barrier = _threading.Barrier(2, timeout=10)
        started: list[int] = []
        errors: list[BaseException] = []

        def fake_process(api_arg, job):
            started.append(job["id"])
            try:
                barrier.wait(timeout=10)
            except BaseException as exc:  # noqa: BLE001 - recorded, asserted below
                errors.append(exc)
                raise
            _time.sleep(0.05)

        with mock.patch.object(muse_worker, "JobApi", lambda key: api):
            self.assertTrue(muse_worker.run_batch(api, 2, fake_process))
        # Claims happened in order, both jobs ran, and the barrier
        # proves they overlapped in time (sequential runs would have
        # timed the barrier out).
        self.assertEqual([301, 302], api.claims)
        self.assertEqual([301, 302], sorted(started))
        self.assertEqual([], errors)

    def test_run_batch_isolates_a_failing_job(self):
        jobs = [{"id": 303, "stale": False}, {"id": 304, "stale": False}]

        class _BatchApi:
            key = "test-key"

            def __init__(self, jobs):
                self.by_id = {j["id"]: j for j in jobs}

            def list_queued(self):
                return list(self.by_id.values())

            def set_status(self, job_id, status, **kwargs):
                return {"id": job_id, "status": status}

            def get_job(self, job_id):
                return dict(self.by_id[job_id])

        api = _BatchApi(jobs)
        attempted: list[int] = []

        def fake_process(api_arg, job):
            attempted.append(job["id"])
            if job["id"] == 303:
                raise RuntimeError("ffmpeg crashed on this window")

        with mock.patch.object(muse_worker, "JobApi", lambda key: api):
            self.assertTrue(muse_worker.run_batch(api, 2, fake_process))
        # The failing job did not stop the other one.
        self.assertEqual([303, 304], sorted(attempted))

    def test_run_batch_returns_false_when_nothing_queued(self):
        class _EmptyApi:
            key = "test-key"

            def list_queued(self):
                return []

        self.assertFalse(muse_worker.run_batch(_EmptyApi(), 2))


if __name__ == "__main__":
    unittest.main()

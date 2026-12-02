<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/**
 * Campaign brief file attach (2026-12-02): POST
 * /api/v1/campaign-brief/extract reads a .pdf / .docx / .txt brief
 * and returns its text for the wizard textarea. The file itself is
 * never stored. Unreadable files, wrong types and the old binary
 * .doc format fail honestly (422) — never invented text.
 */
class CampaignBriefExtractTest extends TestCase
{
    use RefreshDatabase;

    private function extract(User $user, string $path, string $name, ?string $mime = null)
    {
        return $this->actingAs($user, 'sanctum')->post('/api/v1/campaign-brief/extract', [
            'file' => new UploadedFile($path, $name, $mime, null, true),
        ]);
    }

    private function fixturePath(string $name): string
    {
        return base_path('tests/Fixtures/'.$name);
    }

    public function test_txt_extraction_returns_brief_text(): void
    {
        $user = User::factory()->create();

        $response = $this->extract($user, $this->fixturePath('campaign-brief-sample.txt'), 'brief.txt', 'text/plain');

        $response->assertStatus(200);
        $this->assertSame('txt', $response->json('format'));
        $this->assertSame('brief.txt', $response->json('filename'));
        $this->assertFalse($response->json('truncated'));
        $this->assertSame(266, $response->json('characters'));
        $this->assertStringContainsString("Campaign: Bruiser Wolf — Ain't Got Time", $response->json('text'));
        $this->assertStringContainsString('#BruiserWolf', $response->json('text'));
    }

    public function test_pdf_extraction_returns_same_text(): void
    {
        $user = User::factory()->create();

        $response = $this->extract($user, $this->fixturePath('campaign-brief-sample.pdf'), 'brief.pdf', 'application/pdf');

        $response->assertStatus(200);
        $this->assertSame('pdf', $response->json('format'));
        $this->assertFalse($response->json('truncated'));
        $this->assertSame(266, $response->json('characters'));
        $this->assertStringContainsString("Campaign: Bruiser Wolf — Ain't Got Time", $response->json('text'));
        $this->assertStringContainsString('#BruiserWolf', $response->json('text'));
    }

    public function test_docx_extraction_returns_same_text(): void
    {
        $user = User::factory()->create();

        $response = $this->extract(
            $user,
            $this->fixturePath('campaign-brief-sample.docx'),
            'brief.docx',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );

        $response->assertStatus(200);
        $this->assertSame('docx', $response->json('format'));
        $this->assertFalse($response->json('truncated'));
        $this->assertSame(266, $response->json('characters'));
        $this->assertStringContainsString("Campaign: Bruiser Wolf — Ain't Got Time", $response->json('text'));
        $this->assertStringContainsString('#BruiserWolf', $response->json('text'));
    }

    public function test_oversize_file_is_rejected(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->post('/api/v1/campaign-brief/extract', [
            'file' => UploadedFile::fake()->create('big.txt', 10241),
        ]);

        $response->assertStatus(422);
        $this->assertStringContainsString('10 MB', $response->json('message'));
    }

    public function test_wrong_type_is_rejected(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->post('/api/v1/campaign-brief/extract', [
            'file' => UploadedFile::fake()->image('photo.png'),
        ]);

        $response->assertStatus(422);
        $this->assertStringContainsString('Only .pdf, .docx or .txt', $response->json('message'));
    }

    public function test_old_doc_is_rejected_with_honest_message(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->post('/api/v1/campaign-brief/extract', [
            'file' => UploadedFile::fake()->create('brief.doc', 10, 'application/msword'),
        ]);

        $response->assertStatus(422);
        $this->assertSame('unsupported_file', $response->json('error'));
        $this->assertStringContainsString('.docx or .pdf', $response->json('message'));
    }

    public function test_unauthenticated_is_401(): void
    {
        $response = $this->post('/api/v1/campaign-brief/extract', [
            'file' => UploadedFile::fake()->create('brief.txt', 1),
        ]);

        $response->assertStatus(401);
    }

    public function test_long_text_is_truncated_at_5000(): void
    {
        $user = User::factory()->create();
        $path = sys_get_temp_dir().'/clipper-brief-long-'.uniqid().'.txt';
        file_put_contents($path, str_repeat('Campaign brief line. ', 300));

        try {
            $response = $this->extract($user, $path, 'long.txt', 'text/plain');
        } finally {
            @unlink($path);
        }

        $response->assertStatus(200);
        $this->assertTrue($response->json('truncated'));
        $this->assertSame(5000, $response->json('characters'));
        $this->assertSame(5000, mb_strlen($response->json('text')));
    }

    public function test_empty_file_is_rejected(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user, 'sanctum')->post('/api/v1/campaign-brief/extract', [
            'file' => UploadedFile::fake()->create('empty.txt', 0),
        ]);

        $response->assertStatus(422);
        $this->assertSame('extraction_failed', $response->json('error'));
        $this->assertStringContainsString('No readable text', $response->json('message'));
    }

    public function test_corrupt_pdf_is_rejected_honestly(): void
    {
        $user = User::factory()->create();
        $path = sys_get_temp_dir().'/clipper-brief-bad-'.uniqid().'.pdf';
        file_put_contents($path, 'this is not a pdf at all');

        try {
            $response = $this->extract($user, $path, 'bad.pdf', 'application/pdf');
        } finally {
            @unlink($path);
        }

        $response->assertStatus(422);
        $this->assertSame('extraction_failed', $response->json('error'));
    }
}

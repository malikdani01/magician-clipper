/**
 * Studio Editor — render queue (round 5, item 54).
 *
 * A queue of export jobs run SEQUENTIALLY (one MediaRecorder render
 * at a time — two concurrent real-time renders would fight over the
 * video element and the audio graph). A failed job is marked failed
 * and the queue continues with the next one; cancelling stops the
 * queue after the running job finishes. Pure state + async runner —
 * the UI owns the actual `run` functions (e.g. `renderEditorExport`).
 */

import { newId } from './editor-model'

export type RenderJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface RenderJob<T = unknown> {
  id: string
  name: string
  /** What to run, e.g. a single renderEditorExport call. */
  run: () => Promise<T>
  status: RenderJobStatus
  error?: string
  result?: T
  startedAt?: string
  finishedAt?: string
}

export interface RenderQueue {
  jobs: RenderJob[]
}

export function createRenderQueue(): RenderQueue {
  return { jobs: [] }
}

export function enqueueRenderJob<T>(
  queue: RenderQueue,
  job: Omit<RenderJob<T>, 'id' | 'status'>,
): RenderQueue {
  const record: RenderJob = {
    ...job,
    id: newId(),
    status: 'queued',
  } as RenderJob
  return { jobs: [...queue.jobs, record] }
}

/** Mark a queued job cancelled (a running job finishes first). */
export function cancelRenderJob(queue: RenderQueue, id: string): RenderQueue {
  return {
    jobs: queue.jobs.map((j) =>
      j.id === id && j.status === 'queued' ? { ...j, status: 'cancelled' } : j,
    ),
  }
}

export function clearFinishedJobs(queue: RenderQueue): RenderQueue {
  return { jobs: queue.jobs.filter((j) => j.status === 'queued' || j.status === 'running') }
}

export function renderQueueProgress(queue: RenderQueue): { done: number; total: number } {
  const total = queue.jobs.length
  const done = queue.jobs.filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled').length
  return { done, total }
}

/**
 * Run every queued job in order. `onJobUpdate` fires after each job
 * finishes (and when each starts). Returns the final queue. A job
 * that throws is marked failed and the queue continues.
 */
export async function runRenderQueue(
  queue: RenderQueue,
  onJobUpdate?: (queue: RenderQueue) => void,
): Promise<RenderQueue> {
  let current: RenderQueue = {
    jobs: queue.jobs.map((j) => ({ ...j })),
  }
  for (const job of current.jobs) {
    if (job.status !== 'queued') continue
    current = {
      jobs: current.jobs.map((j) =>
        j.id === job.id ? { ...j, status: 'running', startedAt: new Date().toISOString() } : j,
      ),
    }
    onJobUpdate?.(current)
    try {
      const result = await job.run()
      current = {
        jobs: current.jobs.map((j) =>
          j.id === job.id
            ? { ...j, status: 'done', result, finishedAt: new Date().toISOString() }
            : j,
        ),
      }
    } catch (err) {
      current = {
        jobs: current.jobs.map((j) =>
          j.id === job.id
            ? {
                ...j,
                status: 'failed',
                error: err instanceof Error ? err.message : 'Export failed.',
                finishedAt: new Date().toISOString(),
              }
            : j,
        ),
      }
    }
    onJobUpdate?.(current)
  }
  return current
}

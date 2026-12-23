import type { Queue } from 'bullmq';

/** Extra durable work for the single worker. Queue data holds an id only; Mongo owns the state. */
export interface WorkerTask {
  readonly name: string;
  dispatch(queue: Queue): Promise<void>;
  process(id: string, assertOwner: () => Promise<void>): Promise<void>;
}

import { z } from 'zod';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const episodeLimits = Object.freeze({ min: 1, max: 600 });
export const episodeCountSchema = z.int().min(episodeLimits.min).max(episodeLimits.max);
const revision = z.uint32().positive();

export const commandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('snapshot') }),
  z.strictObject({ type: z.literal('start'), id, total: episodeCountSchema }),
  z.strictObject({ type: z.literal('pause'), id, revision }),
  z.strictObject({ type: z.literal('resume'), id, revision }),
  z.strictObject({ type: z.literal('shutdown') }),
]);

const taskSchema = z
  .strictObject({
    id,
    total: episodeCountSchema,
    completed: z.uint32(),
    revision,
    status: z.enum(['running', 'queued', 'paused', 'completed']),
    ahead: z.uint32().positive().max(99).optional(),
  })
  .refine((task) =>
    task.status === 'completed' ? task.completed === task.total : task.completed < task.total,
  );

export const snapshotSchema = z.strictObject({
  version: z.literal(1),
  tasks: z
    .array(taskSchema)
    .max(100)
    .refine((tasks) => {
      if (new Set(tasks.map((task) => task.id)).size !== tasks.length) return false;
      let running = 0;
      let queued = 0;
      for (const task of tasks) {
        if (task.status === 'running') running += 1;
        if (task.ahead !== (task.status === 'queued' ? ++queued : undefined)) return false;
      }
      return running <= 1 && (queued === 0 || running === 1);
    }),
});

// Only window messages carry the public worker identity. No connection secret crosses IPC.
export const instanceIdSchema = z.uuidv4();
export const windowSnapshotSchema = snapshotSchema.extend({
  instanceId: instanceIdSchema,
  workspaceId: z.uuidv4(),
});
export type WindowSnapshot = z.infer<typeof windowSnapshotSchema>;

export type Command = z.infer<typeof commandSchema>;
export type Task = z.infer<typeof taskSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;

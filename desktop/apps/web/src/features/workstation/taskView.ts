import type { Task } from '../../../../../contracts/workstation';

type TaskView = {
  search: string;
  filter: 'all' | Task['status'];
  selectedId?: string;
};

export function taskQuery(search: string) {
  return search.trim().toLowerCase();
}

// Paging follows the selected task. A new result set starts at its first row.
export function updateTaskView(view: TaskView, change: Partial<TaskView>): TaskView {
  const next = { ...view, ...change };
  if (view.filter !== next.filter || taskQuery(view.search) !== taskQuery(next.search)) {
    next.selectedId = undefined;
  }
  return next;
}

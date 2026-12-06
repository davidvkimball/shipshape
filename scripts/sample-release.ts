// A believable release used by the offline demo and the Jira seed script.
// Each entry is what the seed script creates; `state` drives the transition.

export interface SampleIssue {
  ref: string;
  type: 'Story' | 'Bug' | 'Task';
  summary: string;
  description: string;
  priority: 'Highest' | 'High' | 'Medium' | 'Low';
  state: 'todo' | 'progress' | 'done';
  unassigned?: boolean;
  labels?: string[];
  blockedBy?: string;
  staleDays?: number;
}

export const SAMPLE_VERSION = { name: '2.4 Spring Menu', releaseDays: 3 };

export const SAMPLE_ISSUES: SampleIssue[] = [
  { ref: 'A', type: 'Story', summary: 'Online ordering: let customers schedule pickup times', description: 'Acceptance criteria: customer picks a 15 minute slot, slot shows on the kitchen ticket, full slots are hidden.', priority: 'High', state: 'done' },
  { ref: 'B', type: 'Story', summary: '[WEB] Seasonal menu page with photos', description: 'Acceptance criteria: menu loads under 2 seconds on 4G, every item has a photo and price.', priority: 'Medium', state: 'done' },
  { ref: 'C', type: 'Bug', summary: 'Fix: tip amount rounds wrong on split checks', description: 'Tips on split checks are off by a cent.', priority: 'High', state: 'done' },
  { ref: 'D', type: 'Task', summary: 'Faster checkout on mobile', description: 'Cut checkout steps from 4 to 2.', priority: 'Medium', state: 'done' },
  { ref: 'E', type: 'Task', summary: 'Bump payment SDK', description: 'Routine upgrade.', priority: 'Low', state: 'done', labels: ['chore'] },
  { ref: 'F', type: 'Story', summary: 'Gift cards at checkout', description: 'tbd', priority: 'High', state: 'progress', blockedBy: 'G' },
  { ref: 'G', type: 'Task', summary: 'API: payment provider gift card endpoint', description: 'Waiting on provider sandbox keys.', priority: 'Highest', state: 'progress', unassigned: true },
  { ref: 'H', type: 'Bug', summary: 'Pickup reminder text sends twice', description: 'Customers get two SMS reminders.', priority: 'Medium', state: 'todo', staleDays: 20 },
  { ref: 'I', type: 'Story', summary: 'Loyalty points shown on receipt', description: 'Acceptance criteria: receipt shows points earned and balance.', priority: 'Medium', state: 'done' },
  { ref: 'J', type: 'Bug', summary: 'Menu photos blurry on retina screens', description: 'Serve 2x images.', priority: 'Low', state: 'done' },
];

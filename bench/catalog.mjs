// Each row: local name, concise description, required fields, optional fields.
// The fixture describes tools, not executable integrations.
const catalog = {
  files: [
    ['read_file', 'Read a UTF-8 file or a range of lines.', 'path', 'start end'],
    ['write_file', 'Create or replace a text file.', 'path content', 'overwrite'],
    ['append_text', 'Append text to a file.', 'path content'],
    ['move_file', 'Move a file to a new path.', 'path destination'],
    ['copy_file', 'Copy a file without changing its contents.', 'path destination', 'overwrite'],
    ['list_directory', 'List directory entries and types.', 'path', 'recursive limit'],
    ['create_directory', 'Create a directory and its parents.', 'path'],
    ['get_metadata', 'Read file size and timestamps.', 'path'],
    ['find_files', 'Find names matching a pattern.', 'path pattern', 'limit'],
    ['search_text', 'Search file contents for a phrase.', 'path query', 'pattern limit'],
    ['remove_file', 'Remove one file.', 'path'],
    ['compare_files', 'Show a unified diff between two paths.', 'path destination'],
    ['read_many', 'Read several files in order.', 'paths'],
    ['edit_file', 'Replace a matching text fragment.', 'path query content', 'dryRun'],
    ['list_roots', 'Return the permitted workspace roots.'],
  ],
  git: [
    ['status', 'Show staged and unstaged changes.', 'repo', 'path'],
    ['log', 'Read recent commits on a ref.', 'repo', 'ref limit'],
    ['show', 'Inspect a commit and its patch.', 'repo ref'],
    ['diff', 'Compare two revisions.', 'repo base ref', 'path'],
    ['branches', 'List local and remote branches.', 'repo', 'pattern'],
    ['create_branch', 'Create a branch from a commit.', 'repo branch', 'ref'],
    ['switch_branch', 'Switch the working tree to a branch.', 'repo branch'],
    ['stage', 'Add paths to the index.', 'repo paths'],
    ['unstage', 'Remove paths from the index.', 'repo paths'],
    ['commit', 'Record staged changes.', 'repo message'],
    ['tag', 'Attach a named tag to a commit.', 'repo name', 'ref'],
    ['blame', 'Identify the last change to each line.', 'repo path', 'start end'],
    ['fetch', 'Download remote references.', 'repo remote'],
    ['merge', 'Merge another branch into the current branch.', 'repo branch', 'dryRun'],
    ['remotes', 'List configured remote URLs.', 'repo'],
  ],
  issues: [
    ['search', 'Find matching issues in a project.', 'project query', 'limit cursor'],
    ['get', 'Fetch an issue by number.', 'project number'],
    ['create', 'Open an issue.', 'project title body', 'labels'],
    ['close', 'Close an issue as resolved.', 'project number', 'message'],
    ['reopen', 'Restore a closed issue.', 'project number'],
    ['assign', 'Change the owner of an issue.', 'project number user'],
    ['label', 'Apply labels to an issue.', 'project number labels'],
    ['comment', 'Post a comment on an issue.', 'project number body'],
    ['list_comments', 'Page through issue comments.', 'project number', 'cursor limit'],
    ['edit_comment', 'Update a comment by ID.', 'project id body'],
    ['milestones', 'List active milestones.', 'project', 'limit'],
    ['create_milestone', 'Add a milestone with an optional due date.', 'project title', 'date'],
    ['move', 'Transfer an issue to another project.', 'project number destination'],
    ['list_labels', 'List available project labels.', 'project'],
    ['subscribe', 'Watch an issue for updates.', 'project number'],
  ],
  database: [
    ['schemas', 'List schemas visible to this user.', 'database'],
    ['tables', 'List tables in a schema.', 'database schema'],
    ['describe', 'Inspect column names and constraints.', 'database table'],
    ['indexes', 'Inspect indexes on a table.', 'database table'],
    ['query', 'Execute a read query with a row limit.', 'database sql', 'limit'],
    ['explain', 'Return a query plan.', 'database sql'],
    ['count', 'Count rows matching a filter.', 'database table', 'filter'],
    ['insert', 'Insert a single record.', 'database table record'],
    ['update', 'Update matching records.', 'database table filter record', 'dryRun'],
    ['delete', 'Delete matching records.', 'database table filter', 'dryRun'],
    ['export', 'Export query results to a file.', 'database sql path'],
    ['sample', 'Read a sample of table rows.', 'database table', 'limit'],
    ['views', 'List saved views.', 'database schema'],
    ['list_jobs', 'List active database jobs.', 'database'],
    ['cancel_job', 'Request cancellation of a job.', 'database id'],
  ],
  browser: [
    ['open', 'Open a URL in a new tab.', 'url'],
    ['tabs', 'List open browser tabs.'],
    ['close', 'Close a tab by ID.', 'tab'],
    ['navigate', 'Navigate an existing tab.', 'tab url'],
    ['snapshot', 'Read the accessibility tree of a page.', 'tab', 'selector'],
    ['click', 'Click the matching element.', 'tab selector'],
    ['fill', 'Set the value of a form field.', 'tab selector text'],
    ['press', 'Send a keyboard shortcut.', 'tab key'],
    ['screenshot', 'Capture a tab or element.', 'tab', 'selector path'],
    ['wait_for', 'Wait for a matching element to appear.', 'tab selector', 'timeout'],
    ['get_text', 'Extract visible text from an element.', 'tab selector'],
    ['scroll', 'Scroll the page vertically in pixels.', 'tab pixels'],
    ['select', 'Choose an option in a dropdown.', 'tab selector value'],
    ['back', 'Go back one page in history.', 'tab'],
    ['reload', 'Reload the current page.', 'tab'],
  ],
  calendar: [
    ['calendars', 'List accessible calendars.'],
    ['events', 'Read events in a date range.', 'calendar from to', 'limit cursor'],
    ['get_event', 'Fetch an event and guests.', 'calendar id'],
    ['create_event', 'Schedule an event.', 'calendar title from to', 'guests location'],
    ['cancel_event', 'Cancel a meeting.', 'calendar id', 'message'],
    ['reschedule', 'Change the start and end times.', 'calendar id from to'],
    ['invite', 'Invite additional guests.', 'calendar id guests'],
    ['respond', 'Respond to a meeting invitation.', 'calendar id response'],
    ['free_busy', 'Read a calendar availability window.', 'calendar from to'],
    ['find_slot', 'Find a common opening for attendees.', 'guests date minutes'],
    ['search', 'Search calendar event titles.', 'calendar query', 'limit'],
    ['remind', 'Set a reminder before an event.', 'calendar id minutes'],
    ['move_event', 'Transfer an event to another calendar.', 'calendar id destination'],
    ['share', 'Grant a user access to a calendar.', 'calendar user role'],
    ['get_timezone', 'Get the default calendar time zone.', 'calendar'],
  ],
  chat: [
    ['channels', 'List visible channels.', '', 'limit cursor'],
    ['history', 'Read recent messages in a channel.', 'channel', 'limit cursor'],
    ['thread', 'List replies to a message.', 'channel id', 'limit cursor'],
    ['send', 'Post a new message.', 'channel text'],
    ['reply', 'Reply in a message thread.', 'channel id text'],
    ['edit', 'Edit an existing message.', 'channel id text'],
    ['remove', 'Remove a message.', 'channel id'],
    ['search', 'Search messages by keyword.', 'query', 'channel user limit'],
    ['react', 'Add a reaction to a message.', 'channel id emoji'],
    ['pin', 'Pin a message in its channel.', 'channel id'],
    ['members', 'List channel members.', 'channel', 'cursor'],
    ['profile', 'Look up a user profile.', 'user'],
    ['upload', 'Attach a file to a channel.', 'channel path', 'title'],
    ['join', 'Join a public channel.', 'channel'],
    ['set_topic', 'Set the channel topic.', 'channel text'],
  ],
  monitoring: [
    ['services', 'List monitored services.', 'project'],
    ['health', 'Read recent health checks.', 'service', 'limit'],
    ['metrics', 'Find available metric names.', 'service', 'pattern'],
    ['series', 'Read metric samples over time.', 'service metric from to'],
    ['logs', 'Search service logs.', 'service query', 'from to limit'],
    ['trace', 'Look up a distributed trace.', 'id'],
    ['errors', 'List recent application errors.', 'service', 'from limit'],
    ['alerts', 'List triggered alerts.', 'project', 'limit'],
    ['acknowledge', 'Acknowledge a firing alert.', 'id', 'message'],
    ['silence', 'Suppress an alert for a fixed duration.', 'id minutes'],
    ['incidents', 'Read incident history.', 'project', 'limit cursor'],
    ['open_incident', 'Report a new service disruption.', 'service title body'],
    ['resolve', 'Resolve an incident with a summary.', 'id message'],
    ['deployments', 'List recent releases.', 'service', 'limit'],
    ['dashboard', 'Read the panels of a dashboard.', 'id'],
  ],
};

function field(name) {
  if (['paths', 'labels', 'guests'].includes(name)) return { type: 'array', items: { type: 'string' } };
  if (['dryRun', 'recursive', 'overwrite'].includes(name)) return { type: 'boolean' };
  if (['record', 'filter'].includes(name)) return { type: 'object' };
  if (name === 'pixels') return { type: 'integer' };
  if (['start', 'end', 'limit', 'number', 'minutes', 'timeout'].includes(name)) return { type: 'integer', minimum: 1 };
  if (name === 'url') return { type: 'string', format: 'uri' };
  if (['from', 'to'].includes(name)) return { type: 'string', format: 'date-time' };
  return { type: 'string' };
}

export function eagerTools() {
  return Object.entries(catalog).flatMap(([server, rows]) => rows.map(([name, description, required = '', optional = '']) => {
    const keys = (required + ' ' + optional).trim().split(' ').filter(Boolean);
    return {
      name: server + '.' + name, description,
      inputSchema: {
        type: 'object', properties: Object.fromEntries(keys.map(key => [key, field(key)])),
        required: required ? required.split(' ') : [], additionalProperties: false,
      },
    };
  }));
}

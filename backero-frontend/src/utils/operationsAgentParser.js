import dayjs from 'dayjs';

const DEPARTMENTS = ['Marketing', 'Marketplace', 'Sales', 'Production', 'R&D', 'Operations', 'Accounts & Finance', 'HR'];

const displayName = (user) => [user?.firstName, user?.lastName].filter(Boolean).join(' ');

function dueDateFromCommand(text) {
  const lower = text.toLowerCase();
  const nextFriday = dayjs().day() <= 5 ? dayjs().day(5) : dayjs().add(1, 'week').day(5);
  if (lower.includes('tomorrow')) return dayjs().add(1, 'day');
  if (lower.includes('today')) return dayjs();
  if (lower.includes('friday')) return nextFriday;
  const numeric = text.match(/\b(?:by|before|on)\s+(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/i);
  if (numeric) {
    const [, day, month, rawYear] = numeric;
    const year = rawYear ? (rawYear.length === 2 ? `20${rawYear}` : rawYear) : String(dayjs().year());
    const candidate = dayjs(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
    if (candidate.isValid()) return candidate;
  }
  const named = text.match(/\b(?:by|before|on)\s+(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{4}))?\b/i);
  if (named) {
    const [, day, monthName, rawYear] = named;
    const candidate = dayjs(`${day} ${monthName} ${rawYear || dayjs().year()}`);
    if (candidate.isValid()) return candidate;
  }
  return dayjs().add(2, 'day');
}

export function parseOperationsCommand(input, users = []) {
  const text = input.trim();
  const lower = text.toLowerCase();
  // A workflow task has one accountable owner. If the command mentions more
  // than one person, keep the first owner and add the rest as watchers.
  const namedUsers = users.filter((user) => {
    const names = [displayName(user), user?.firstName, user?.lastName]
      .map((name) => String(name || '').trim().toLowerCase())
      .filter((name) => name.length >= 2);
    return names.some((name) => lower.includes(name));
  }).filter((user, index, matches) => matches.findIndex((match) => match?._id === user?._id) === index);
  const namedUser = namedUsers[0];
  const department = DEPARTMENTS.find((item) => lower.includes(item.toLowerCase()))
    || (lower.includes('amazon') || lower.includes('flipkart') || lower.includes('meesho') || lower.includes('snapdeal') ? 'Marketplace' : 'Operations');
  const platform = ['Amazon', 'Flipkart', 'Meesho', 'Snapdeal', 'Myntra', 'JioMart'].find((item) => lower.includes(item.toLowerCase()));
  const priority = lower.includes('critical') || lower.includes('urgent') ? 'critical'
    : lower.includes('high') ? 'high' : lower.includes('low') ? 'low' : 'medium';
  const title = text
    .replace(/^(assign|create|add|remind|follow up)\s+/i, '')
    .replace(/\s+(to|for)\s+[\w\s]+?(?:\s+(by|before|on)\s+.+)?$/i, '')
    .replace(/\s+(by|before|on)\s+(today|tomorrow|friday|monday|tuesday|wednesday|thursday|saturday|sunday).*/i, '')
    .replace(/\s+(by|before|on)\s+\d{1,2}(?:[/-]\d{1,2}(?:[/-]\d{2,4})?|\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?).*/i, '')
    .replace(/,?\s*(high|medium|low|critical|urgent)\s+priority\b/i, '')
    .trim();
  return {
    title: title || 'New workflow task', description: text, department, platform, priority,
    dueDate: dueDateFromCommand(text).toISOString(), assignedTo: namedUser?._id || '',
    watchers: namedUsers.slice(1).map((user) => user._id),
    assigneeNames: namedUsers.map(displayName).filter(Boolean),
    reminder: 'If no update by 4:30 PM',
  };
}

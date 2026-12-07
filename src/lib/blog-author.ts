const editorialNames = new Set([
  '', 'alpha digital agency', 'alpha digital agent', 'alpha digital editorial',
  'alpha digital translator', 'hotel editorial team', 'daniel santoso',
]);

export function blogAuthorName(registered?: string | null, legacy?: string | null) {
  const name = registered?.trim();
  const credit = legacy?.trim();
  if (name && name.toLowerCase() === 'daniel santoso') return 'Daniel Santoso';
  if (name && !editorialNames.has(name.toLowerCase())) return name;
  if (credit && !editorialNames.has(credit.toLowerCase())) return credit;
  return 'Daniel Santoso';
}

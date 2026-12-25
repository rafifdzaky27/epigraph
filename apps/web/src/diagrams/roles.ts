/** "older brother of" gives "older brother": the short role that stands on a line or under a name. */
export const bareRole = (label: string): string => {
  const short = label
    .trim()
    .replace(/^(serve[sd]?|act(s|ed)?|work(s|ed)?) as /i, '')
    .replace(/^(a|an|the|(his|her|their)( own)?) /i, '')
    .replace(/\s+(who|that|which)\b.*$/i, '')
    .replace(/\s+(in|of|on|for|to|at|under|from|with)\s+(his|her|their)\b.*$/i, '')
    .replace(/(\s+(of|to|in|for|with|at|by|from|under))+$/i, '')
    .trim();
  return short || label;
};

const PLAIN =
  /^((older|elder|oldest|eldest|younger|youngest|little|big|twin) )*(parent|mother|father|son|daughter|child|sibling|brother|sister|spouse|husband|wife|partner|married|widow|widower)s?$/i;

/** The lines of a family tree already say these. */
export const isPlainRole = (label: string): boolean => PLAIN.test(bareRole(label));

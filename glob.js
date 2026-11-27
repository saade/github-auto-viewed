const GlobMatcher = (() => {
  const SPECIAL = /[\\^$.*+?()[\]{}|]/;

  const escape = (char) => (SPECIAL.test(char) ? `\\${char}` : char);

  function toRegExp(glob) {
    let source = '';
    let braceDepth = 0;

    for (let i = 0; i < glob.length; i++) {
      const char = glob[i];

      if (char === '\\' && i + 1 < glob.length) {
        source += escape(glob[++i]);
      } else if (char === '*') {
        if (glob[i + 1] === '*') {
          i++;
          if (glob[i + 1] === '/') {
            i++;
            source += '(?:.*/)?';
          } else {
            source += '.*';
          }
        } else {
          source += '[^/]*';
        }
      } else if (char === '?') {
        source += '[^/]';
      } else if (char === '{') {
        braceDepth++;
        source += '(?:';
      } else if (char === '}' && braceDepth > 0) {
        braceDepth--;
        source += ')';
      } else if (char === ',' && braceDepth > 0) {
        source += '|';
      } else {
        source += escape(char);
      }
    }

    if (braceDepth > 0) return null;
    return new RegExp(`^${source}$`);
  }

  function compile(text) {
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((pattern) => {
        let glob = pattern.replace(/^\//, '');
        if (glob.endsWith('/')) glob += '**';
        return { pattern, matchFullPath: pattern.includes('/'), regexp: toRegExp(glob) };
      })
      .filter((rule) => rule.regexp);
  }

  function matches(rules, path) {
    const basename = path.slice(path.lastIndexOf('/') + 1);
    return rules.some((rule) => rule.regexp.test(rule.matchFullPath ? path : basename));
  }

  return { compile, matches };
})();

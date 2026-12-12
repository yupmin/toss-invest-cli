/** Compare two semver strings (major.minor.patch, optional prerelease ignored for ordering). */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const parse = (v: string): number[] => {
    const core = v.trim().split('-')[0] ?? v;
    const parts = core.split('.').map((n) => Number.parseInt(n, 10));
    if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
      throw new Error(`Invalid semver: ${v}`);
    }
    return parts;
  };
  const av = parse(a);
  const bv = parse(b);
  for (let i = 0; i < 3; i++) {
    const ai = av[i] ?? 0;
    const bi = bv[i] ?? 0;
    if (ai < bi) {
      return -1;
    }
    if (ai > bi) {
      return 1;
    }
  }
  return 0;
}

export function semverLt(a: string, b: string): boolean {
  return compareSemver(a, b) < 0;
}

export function semverEq(a: string, b: string): boolean {
  return compareSemver(a, b) === 0;
}
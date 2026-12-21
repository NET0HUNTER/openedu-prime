/**
 * Quiz grading shared by the API (authoritative, server-side marking) and the UI.
 * Answer keys never need to reach the student's browser.
 */

/** Split a choices field ("one per line" or pipe-separated) into options. */
export function parseChoices(raw: unknown): string[] {
  return String(raw ?? '')
    .split(/\r?\n|\|/)
    .map((o) => o.trim())
    .filter(Boolean);
}

const norm = (v: unknown, caseSensitive: boolean) => {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ');
  return caseSensitive ? s : s.toLowerCase();
};

/** Normalize short-answer / equation text by collapsing spaces around math operators (e.g. `f=ma` === `F = ma`). */
const normShortAnswer = (v: unknown, caseSensitive: boolean) => {
  const s = norm(v, caseSensitive)
    .replace(/\s*([=+\-*/^×·])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
};

export type QuizGrade = {
  correct: boolean | null;
  earned: number;
  possible: number;
  matchedCount?: number;
  expectedCount?: number;
  wrongCount?: number;
};

/**
 * Grade one question. `correct: null` means it needs manual marking by the teacher
 * (descriptive questions, or no answer key configured) and is never auto-awarded.
 */
export function gradeQuestion(q: Record<string, any>, given: unknown): QuizGrade {
  const possible = Number(q.mark ?? q.marks ?? 0) || 0;
  const key = String(q.answer ?? q.correct_answer ?? '').trim();
  const type = String(q.que_type ?? q.qtype ?? 'optional');
  if (type === 'descriptive' || !key) return { correct: null, earned: 0, possible };
  const cs = Boolean(q.case_sensitive);
  let ok = false;
  if (type === 'multiple_choice') {
    // Answer key may list correct choices one per line, pipe- or comma-separated.
    const want = Array.from(new Set(key.split(/\r?\n|\||,/).map((k) => norm(k, cs)).filter(Boolean))).sort();
    const got = Array.from(new Set((Array.isArray(given) ? given : parseChoices(given)).map((g) => norm(g, cs)).filter(Boolean))).sort();
    const wantSet = new Set(want);
    const matchedCount = got.filter((g) => wantSet.has(g)).length;
    const wrongCount = got.filter((g) => !wantSet.has(g)).length;
    ok = want.length > 0 && want.length === got.length && want.every((w, i) => w === got[i]);
    return {
      correct: ok,
      earned: ok ? possible : 0,
      possible,
      matchedCount,
      expectedCount: want.length,
      wrongCount,
    };
  } else if (type === 'numeric') {
    const a = Number(String(given ?? '').replace(/,/g, ''));
    const b = Number(key.replace(/,/g, ''));
    ok = String(given ?? '').trim() !== '' && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-6;
  } else if (type === 'blank') {
    const g = Array.isArray(given) ? given.join(' ') : given;
    ok = normShortAnswer(g, cs) !== '' && normShortAnswer(g, cs) === normShortAnswer(key, cs);
  } else {
    const g = Array.isArray(given) ? given.join(' ') : given;
    ok = norm(g, cs) !== '' && norm(g, cs) === norm(key, cs);
  }
  return { correct: ok, earned: ok ? possible : 0, possible };
}

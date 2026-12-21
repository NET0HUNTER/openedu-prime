import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Download, ExternalLink, CheckCircle2, XCircle } from 'lucide-react';
import { callKw } from '../../lib/api';
import { getYouTubeEmbedUrl } from '../../lib/format';
import { parseChoices } from '../../../shared/quizGrading';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Convert a Google Drive / Docs share link into its embeddable preview URL. */
export function getDocumentPreviewUrl(url: unknown): string | null {
  const s = String(url ?? '').trim();
  if (!/^https?:\/\//i.test(s)) return null;
  const drive = s.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=)([\w-]{10,})/i);
  if (drive) return `https://drive.google.com/file/d/${drive[1]}/preview`;
  const docs = s.match(/docs\.google\.com\/(document|presentation|spreadsheets)\/d\/([\w-]{10,})/i);
  if (docs) return `https://docs.google.com/${docs[1]}/d/${docs[2]}/preview`;
  if (/\.pdf(\?|#|$)/i.test(s)) return s;
  return null;
}

/* ------------------------------------------------------------------ */
/* PDF / document viewer                                               */
/* ------------------------------------------------------------------ */

const PdfFromDataUrl: React.FC<{ dataUrl: string; title: string; fileName: string }> = ({ dataUrl, title, fileName }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const isPdf = dataUrl.startsWith('data:application/pdf');
  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    fetch(dataUrl)
      .then((r) => r.blob())
      .then((b) => {
        if (cancelled) return;
        url = URL.createObjectURL(b);
        setBlobUrl(url);
      })
      .catch(() => setBlobUrl(null));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [dataUrl]);

  return (
    <div className="space-y-2">
      {isPdf && blobUrl ? (
        <iframe src={blobUrl} title={title} className="w-full h-[640px] rounded-lg border border-slate-200 bg-slate-50" />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 flex items-center gap-3">
          <FileText size={28} className="text-slate-500" />
          <div className="text-slate-700">
            <div className="font-semibold">{fileName}</div>
            <div className="text-[11px] text-slate-500">This file type cannot be previewed in the browser. Download it to open.</div>
          </div>
        </div>
      )}
      <div className="flex items-center gap-3 text-xs">
        <a href={blobUrl || dataUrl} download={fileName} className="inline-flex items-center gap-1 text-[var(--oe-brand-primary)] font-medium hover:underline">
          <Download size={13} /> Download {fileName}
        </a>
        {blobUrl && (
          <a href={blobUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-slate-600 hover:underline">
            <ExternalLink size={13} /> Open in new tab
          </a>
        )}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Inline lesson quiz                                                  */
/* ------------------------------------------------------------------ */

const LessonQuiz: React.FC<{
  quizId: number;
  passPct: number;
  user: any;
  onPassed?: () => void | Promise<void>;
}> = ({ quizId, passPct, user, onPassed }) => {
  type Grade = {
    correct: boolean | null;
    earned: number;
    possible: number;
    correct_answer?: string;
    matchedCount?: number;
    expectedCount?: number;
    wrongCount?: number;
  };
  const [quiz, setQuiz] = useState<any>(null);
  const [questions, setQuestions] = useState<any[]>([]);
  const [answers, setAnswers] = useState<Record<number, string | string[]>>({});
  const [result, setResult] = useState<null | { earned: number; possible: number; pct: number; pending: number; passed: boolean; grades: Record<number, Grade> }>(null);
  const [busy, setBusy] = useState(false);
  const [confirmUnanswered, setConfirmUnanswered] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setResult(null);
    setAnswers({});
    setError(null);
    Promise.all([
      callKw('op.quiz', 'search_read', { all_companies: true, domain: { id: quizId } }),
      callKw('op.quiz.line', 'search_read', { all_companies: true, domain: { quiz_id: quizId } }),
    ])
      .then(([qz, lines]) => {
        setQuiz((qz.records ?? []).find((r: any) => Number(r.id) === Number(quizId)) ?? null);
        const qs = (lines.records ?? []).filter((l: any) => Number(l.quiz_id) === Number(quizId));
        qs.sort((a: any, b: any) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0) || a.id - b.id);
        setQuestions(qs);
      })
      .catch((e) => setError(e?.message || 'Unable to load quiz'));
  }, [quizId]);

  const totalPossible = useMemo(() => questions.reduce((s, q) => s + (Number(q.mark) || 0), 0), [questions]);

  if (error) return <div className="p-4 rounded border border-rose-200 bg-rose-50 text-rose-700 text-xs">{error}</div>;
  if (!quiz) return <div className="p-4 text-xs text-slate-500">Loading quiz...</div>;
  if (questions.length === 0) {
    return (
      <div className="p-4 rounded border border-slate-200 bg-slate-50 text-xs text-slate-600">
        The teacher has not added questions to <span className="font-semibold">{quiz.name}</span> yet.
      </div>
    );
  }

  const unansweredCount = questions.filter((q) => {
    const a = answers[q.id];
    return a === undefined || (Array.isArray(a) ? a.length === 0 : String(a).trim() === '');
  }).length;

  const submit = async (force = false) => {
    if (busy) return;
    if (unansweredCount > 0 && !force) {
      setConfirmUnanswered(true);
      return;
    }
    setConfirmUnanswered(false);
    setBusy(true);
    try {
      // Marked on the server: learners never receive the answer key.
      const res = await callKw('op.quiz', 'submit_attempt', {
        id: quizId,
        args: { answers, pass_percentage: passPct },
      });
      const d = res.data;
      setResult({ earned: d.earned, possible: d.possible, pct: d.pct, pending: d.pending, passed: d.passed, grades: d.grades ?? {} });
      if (d.passed && onPassed) await onPassed();
    } catch (e: any) {
      setError(e?.message || 'Submission failed');
    } finally {
      setBusy(false);
    }
  };

  const reveal = Boolean(result);

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
        <div>
          <div className="font-semibold text-slate-800">{quiz.name}</div>
          <div className="text-slate-500">
            {questions.length} question(s) · {totalPossible} marks · Pass mark {passPct}%
          </div>
        </div>
      </div>

      {questions.map((q, idx) => {
        const choices = parseChoices(q.options);
        const g = result?.grades[q.id];
        const a = answers[q.id];
        const locked = Boolean(result);
        return (
          <div key={q.id} className="p-3 rounded-lg border border-slate-200 bg-white space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="font-semibold text-slate-800">{idx + 1}. {q.name}</div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-slate-500">{Number(q.mark) || 0} marks</span>
                {g && g.correct === true && <CheckCircle2 size={15} className="text-emerald-600" />}
                {g && g.correct === false && <XCircle size={15} className="text-rose-600" />}
                {g && g.correct === null && <span className="text-[10.5px] text-amber-700 font-semibold">Teacher to mark</span>}
              </div>
            </div>

            {q.que_type === 'multiple_choice' && choices.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {choices.map((opt) => {
                  const arr = Array.isArray(a) ? a : [];
                  return (
                    <label key={opt} className="flex items-center gap-2 p-2 rounded border border-slate-200 hover:bg-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={locked}
                        checked={arr.includes(opt)}
                        onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.checked ? [...arr, opt] : arr.filter((x) => x !== opt) }))}
                        className="accent-[var(--oe-brand-primary)]"
                      />
                      <span>{opt}</span>
                    </label>
                  );
                })}
              </div>
            ) : choices.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {choices.map((opt) => (
                  <label key={opt} className="flex items-center gap-2 p-2 rounded border border-slate-200 hover:bg-slate-50 cursor-pointer">
                    <input
                      type="radio"
                      name={`lq_${q.id}`}
                      disabled={locked}
                      checked={a === opt}
                      onChange={() => setAnswers((p) => ({ ...p, [q.id]: opt }))}
                      className="accent-[var(--oe-brand-primary)]"
                    />
                    <span>{opt}</span>
                  </label>
                ))}
              </div>
            ) : q.que_type === 'descriptive' ? (
              <textarea
                rows={3}
                disabled={locked}
                value={String(a ?? '')}
                onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                placeholder="Write your answer..."
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              />
            ) : (
              <input
                type={q.que_type === 'numeric' ? 'number' : 'text'}
                disabled={locked}
                value={String(a ?? '')}
                onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                placeholder="Type your answer..."
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              />
            )}

            {reveal && g && g.correct === false && g.expectedCount && g.expectedCount > 1 && (
              <div className="text-[11px] text-amber-800">
                You picked {g.matchedCount ?? 0} of {g.expectedCount} right choices{g.wrongCount ? ` (plus ${g.wrongCount} incorrect)` : ''} — all {g.expectedCount} are needed for full marks.
              </div>
            )}
            {reveal && g && g.correct === false && g.correct_answer && (
              <div className="text-[11px] text-slate-600">Correct answer: <span className="font-semibold">{String(g.correct_answer)}</span></div>
            )}
          </div>
        );
      })}

      {result ? (
        <div
          className={`p-4 rounded-lg border font-semibold ${
            result.passed
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : result.pending > 0
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {result.passed
            ? `${result.pct >= 80 ? 'Excellent work' : 'Well done'}! Passed with ${result.pct}% (${result.earned} / ${result.possible}). Lesson marked complete.`
            : `Keep practicing! Your Score: ${result.pct}% (${result.earned} / ${result.possible}). Pass mark is ${passPct}%.${result.pending > 0 ? '' : ' Check the answers above and try again.'}`}
          {result.pending > 0 && (
            <div className="mt-1 font-normal">
              {result.pending} written answer(s) will be marked by your teacher{result.passed ? ' and may raise your score.' : '. Your final score may change once marked.'}
            </div>
          )}
          {!result.passed && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => { setResult(null); setAnswers({}); setConfirmUnanswered(false); }}
                className="px-3 py-1.5 rounded bg-white border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
              >
                Try Again
              </button>
            </div>
          )}
        </div>
      ) : confirmUnanswered ? (
        <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex flex-wrap items-center justify-between gap-3">
          <div>
            You still have <strong>{unansweredCount}</strong> unanswered {unansweredCount === 1 ? 'question' : 'questions'}. Do you want to finish anyway?
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmUnanswered(false)}
              className="px-3 py-1.5 rounded bg-white border border-amber-300 text-amber-900 font-semibold"
            >
              Keep Answering
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => submit(true)}
              className="px-3.5 py-1.5 rounded bg-[var(--oe-brand-primary)] text-white font-semibold disabled:opacity-60"
            >
              {busy ? 'Submitting...' : 'Submit Anyway'}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => submit(false)}
          className="px-5 py-2 rounded font-semibold text-white bg-[var(--oe-brand-primary)] disabled:opacity-60"
        >
          {busy ? 'Submitting...' : 'Submit Quiz'}
        </button>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Lesson content switch                                               */
/* ------------------------------------------------------------------ */

export const LessonContent: React.FC<{
  mod: any;
  user: any;
  onQuizPassed?: () => void | Promise<void>;
}> = ({ mod, user, onQuizPassed }) => {
  const cat = String(mod.module_category || 'document');
  const notes = mod.body ? (
    <div
      className="prose prose-sm max-w-none text-xs text-slate-700 bg-slate-50 p-4 rounded-lg border border-slate-200 leading-relaxed"
      dangerouslySetInnerHTML={{ __html: String(mod.body) }}
    />
  ) : null;
  const meta = (label: string) => (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
      <span className="font-semibold text-slate-800">{label}</span>
      {mod.completion_time ? <span className="text-slate-500">· Estimated time: {Math.round(Number(mod.completion_time) * 60)} mins</span> : null}
    </div>
  );

  // Video
  const ytEmbed = getYouTubeEmbedUrl(mod.video_url || mod.embed_code || '');
  if (cat === 'video' || ytEmbed) {
    const directVideo = !ytEmbed && /\.(mp4|webm|ogg)(\?|$)/i.test(String(mod.video_url || ''));
    return (
      <div className="space-y-4">
        {ytEmbed ? (
          <div className="relative w-full aspect-video rounded-xl overflow-hidden shadow-lg border border-slate-800 bg-black">
            <iframe
              src={ytEmbed}
              title={mod.name}
              className="w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
            />
          </div>
        ) : directVideo ? (
          <video src={mod.video_url} controls className="w-full rounded-xl border border-slate-200 bg-black" />
        ) : (
          <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
            No video link has been added to this lesson yet.
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
          {meta('Video Lesson')}
          {mod.video_url && (
            <a href={mod.video_url} target="_blank" rel="noreferrer" className="text-xs text-[var(--oe-brand-primary)] hover:underline font-medium inline-flex items-center gap-1">
              Watch on YouTube <ExternalLink size={12} />
            </a>
          )}
        </div>
        {notes}
      </div>
    );
  }

  // Document / PDF
  if (cat === 'document') {
    const data = typeof mod.document_binary_content === 'string' && mod.document_binary_content.startsWith('data:') ? mod.document_binary_content : null;
    const preview = getDocumentPreviewUrl(mod.document_google_url);
    return (
      <div className="space-y-4">
        {meta('Reading / Document')}
        {data ? (
          <PdfFromDataUrl dataUrl={data} title={mod.name} fileName={String(mod.document_name || `${mod.name}.pdf`)} />
        ) : preview ? (
          <div className="space-y-2">
            <iframe src={preview} title={mod.name} className="w-full h-[640px] rounded-lg border border-slate-200 bg-slate-50" allow="autoplay" />
            <a href={mod.document_google_url} target="_blank" rel="noreferrer" className="text-xs inline-flex items-center gap-1 text-[var(--oe-brand-primary)] font-medium hover:underline">
              <ExternalLink size={13} /> Open original document
            </a>
          </div>
        ) : mod.document_google_url ? (
          <a href={mod.document_google_url} target="_blank" rel="noreferrer" className="text-xs inline-flex items-center gap-1 text-[var(--oe-brand-primary)] font-medium hover:underline">
            <ExternalLink size={13} /> Open document
          </a>
        ) : !notes ? (
          <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">No document has been attached to this lesson yet.</div>
        ) : null}
        {notes}
      </div>
    );
  }

  // Image / infographic
  if (cat === 'infographic') {
    const src = (typeof mod.image_binary_content === 'string' && mod.image_binary_content.startsWith('data:image') && mod.image_binary_content) || mod.image_google_url;
    return (
      <div className="space-y-4">
        {meta('Infographic')}
        {src ? (
          <img src={src} alt={mod.name} className="w-full rounded-lg border border-slate-200 bg-white object-contain max-h-[720px]" />
        ) : (
          <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">No image has been attached to this lesson yet.</div>
        )}
        {notes}
      </div>
    );
  }

  // Audio
  if (cat === 'audio') {
    return (
      <div className="space-y-4">
        {meta('Audio Lesson')}
        {mod.audio_url ? (
          <audio src={mod.audio_url} controls className="w-full" />
        ) : (
          <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">No audio link has been added to this lesson yet.</div>
        )}
        {notes}
      </div>
    );
  }

  // Quiz
  if (cat === 'quiz') {
    return (
      <div className="space-y-4">
        {meta('Lesson Quiz')}
        {notes}
        {mod.quiz_id ? (
          <LessonQuiz quizId={Number(mod.quiz_id)} passPct={Number(mod.pass_percentage) || 50} user={user} onPassed={onQuizPassed} />
        ) : (
          <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">No quiz has been linked to this lesson yet.</div>
        )}
      </div>
    );
  }

  // Article
  return (
    <div className="space-y-4">
      {meta('Article')}
      {notes ?? <div className="p-6 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">This lesson has no content yet.</div>}
    </div>
  );
};

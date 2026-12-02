import { useState } from 'react';
import { useStore } from '../state/store';
import { agentLabel } from '../lib/format';
import { sceneToScreen } from './OfficeCanvas';
import { ROOM } from '../data/room';
import { asset } from '../lib/assets';

export function QuestionToasts() {
  const questions = useStore((s) => s.questions);
  const answerQuestion = useStore((s) => s.answerQuestion);
  const rejectQuestion = useStore((s) => s.rejectQuestion);
  const sessions = useStore((s) => s.sessions);

  const current = questions[0];
  const [selections, setSelections] = useState<Record<number, string[]>>({});
  const [customText, setCustomText] = useState<Record<number, string>>({});

  if (!current) return null;

  const session = sessions.find((s) => s.id === current.sessionID);
  const agentName = session ? agentLabel(session) : 'An agent';
  const point = sceneToScreen(ROOM.width / 2, ROOM.height * 0.34);

  const toggle = (qi: number, label: string, multiple?: boolean) => {
    setSelections((prev) => {
      const cur = prev[qi] ?? [];
      if (multiple) {
        return { ...prev, [qi]: cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label] };
      }
      return { ...prev, [qi]: cur.includes(label) && cur.length === 1 ? [] : [label] };
    });
  };

  const submit = () => {
    const answers = current.questions.map((q, qi) => {
      const sel = selections[qi] ?? [];
      const txt = (customText[qi] ?? '').trim();
      if (txt) return [...sel, txt];
      return sel;
    });
    // Ensure each question has at least an empty array.
    const normalized = answers.map((a) => (a.length ? a : []));
    void answerQuestion(current.id, normalized);
    setSelections({});
    setCustomText({});
  };

  return (
    <>
      {point && (
        <span
          className="alert-sprite"
          style={{
            left: point.x,
            top: point.y - 48,
            backgroundImage: `url(${asset('sprites/icons/alert.png')})`,
          }}
          aria-hidden="true"
        />
      )}
      <div className="permission-panel" data-testid="question-toast" role="alertdialog" aria-label="Question">
        <div className="permission-warn">
          <span className="sprite-warn" style={{ backgroundImage: `url(${asset('sprites/icons/alert.png')})` }} aria-hidden="true" />
          <span>{agentName} asks:</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
          {current.questions.map((q, qi) => (
            <div key={qi}>
              {q.header && <div style={{ fontWeight: 600, fontSize: 12 }}>{q.header}</div>}
              <div style={{ fontSize: 13, marginBottom: 4 }}>{q.question}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {q.options.map((opt) => {
                  const sel = (selections[qi] ?? []).includes(opt.label);
                  return (
                    <button
                      type="button"
                      key={opt.label}
                      className={sel ? 'btn btn-green' : 'btn btn-ghost'}
                      onClick={() => toggle(qi, opt.label, q.multiple)}
                      title={opt.description}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {q.custom !== false && (
                <input
                  type="text"
                  aria-label="Custom answer"
                  placeholder="Type your own answer…"
                  value={customText[qi] ?? ''}
                  onChange={(e) => setCustomText((p) => ({ ...p, [qi]: e.target.value }))}
                  style={{ marginTop: 4, width: '100%' }}
                />
              )}
            </div>
          ))}
        </div>
        <div className="permission-actions" style={{ marginTop: 8 }}>
          <button type="button" className="btn btn-green" data-testid="question-submit" onClick={submit} aria-label="Submit answer">
            [SUBMIT]
          </button>
          <button type="button" className="btn btn-red" data-testid="question-reject" onClick={() => void rejectQuestion(current.id)} aria-label="Reject">
            [SKIP]
          </button>
          <span className="permission-queue">
            QUEUE {questions.length > 1 ? `1 / ${questions.length}` : '1 / 1'}
          </span>
        </div>
      </div>
    </>
  );
}

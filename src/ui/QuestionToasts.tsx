import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { agentLabel } from '../lib/format';
import { Icon } from './Icon';

export function QuestionToasts() {
  const questions = useStore((s) => s.questions);
  const answerQuestion = useStore((s) => s.answerQuestion);
  const rejectQuestion = useStore((s) => s.rejectQuestion);
  const sessions = useStore((s) => s.sessions);
  const selectedSession = useStore((s) => s.selectedSession);
  const logsOpen = useStore((s) => s.logsOpen);

  const current = questions[0];
  const [selections, setSelections] = useState<Record<number, string[]>>({});
  const [customText, setCustomText] = useState<Record<number, string>>({});

  useEffect(() => {
    setSelections({});
    setCustomText({});
  }, [current?.id]);

  if (!current) return null;
  if (selectedSession && logsOpen && current.sessionID === selectedSession) return null;

  const session = sessions.find((s) => s.id === current.sessionID);
  const agentName = session ? agentLabel(session) : 'An agent';

  const toggle = (questionIndex: number, label: string, multiple?: boolean) => {
    setSelections((previous) => {
      const selected = previous[questionIndex] ?? [];
      if (multiple) {
        return {
          ...previous,
          [questionIndex]: selected.includes(label)
            ? selected.filter((entry) => entry !== label)
            : [...selected, label],
        };
      }
      return {
        ...previous,
        [questionIndex]:
          selected.includes(label) && selected.length === 1 ? [] : [label],
      };
    });
  };

  const submit = () => {
    const answers = current.questions.map((question, questionIndex) => {
      const selected = selections[questionIndex] ?? [];
      const custom = (customText[questionIndex] ?? '').trim();
      if (custom) return [...selected, custom];
      return selected;
    });
    void answerQuestion(current.id, answers);
    setSelections({});
    setCustomText({});
  };

  return (
    <section className="os-approval-card os-approval-toast is-question" data-testid="question-toast" role="alertdialog" aria-label="Question">
      <div className="os-approval-head">
        <span className="os-approval-icon" aria-hidden="true">
          <Icon name="question" size={15} />
        </span>
        <span className="os-approval-title">{agentName} asks:</span>
        <span className="os-approval-model">
          {current.questions.length} question{current.questions.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="os-question-list">
        {current.questions.map((question, questionIndex) => (
          <div className="os-question" key={questionIndex}>
            {question.header && <div className="os-question-header">{question.header}</div>}
            <div className="os-question-text">{question.question}</div>
            <div className="os-question-options">
              {question.options.map((option) => {
                const selected = (selections[questionIndex] ?? []).includes(option.label);
                return (
                  <button
                    type="button"
                    key={option.label}
                    className={`os-button${selected ? ' is-selected' : ''}`}
                    onClick={() => toggle(questionIndex, option.label, question.multiple)}
                    title={option.description}
                    aria-pressed={selected}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            {question.custom !== false && (
              <input
                type="text"
                className="os-question-input"
                aria-label="Custom answer"
                placeholder="Type your own answer…"
                value={customText[questionIndex] ?? ''}
                onChange={(event) =>
                  setCustomText((previous) => ({ ...previous, [questionIndex]: event.target.value }))
                }
              />
            )}
          </div>
        ))}
      </div>
      <div className="os-approval-actions">
        <button
          type="button"
          className="os-button is-amber"
          data-testid="question-submit"
          onClick={submit}
          aria-label="Submit answer"
        >
          Submit
        </button>
        <button
          type="button"
          className="os-button"
          data-testid="question-reject"
          onClick={() => void rejectQuestion(current.id)}
          aria-label="Reject"
        >
          Skip
        </button>
        <span className="os-approval-queue">
          QUEUE {questions.length > 1 ? `1 / ${questions.length}` : '1 / 1'}
        </span>
      </div>
    </section>
  );
}

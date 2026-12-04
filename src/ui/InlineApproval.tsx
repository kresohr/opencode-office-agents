import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { agentLabel, resolveModelName } from '../lib/format';
import { Icon } from './Icon';

interface Props {
  sessionId: string | null;
}

export function InlineApproval({ sessionId }: Props) {
  const permissions = useStore((s) => s.permissions);
  const questions = useStore((s) => s.questions);
  const sessions = useStore((s) => s.sessions);
  const agents = useStore((s) => s.agents);
  const providers = useStore((s) => s.providers);
  const storeModel = useStore((s) => s.model);
  const approve = useStore((s) => s.approve);
  const answerQuestion = useStore((s) => s.answerQuestion);
  const rejectQuestion = useStore((s) => s.rejectQuestion);

  const permission = sessionId ? permissions.find((item) => item.sessionID === sessionId) : undefined;
  const question = sessionId ? questions.find((item) => item.sessionID === sessionId) : undefined;
  const session = sessionId ? sessions.find((item) => item.id === sessionId) : undefined;
  const agentName = session ? agentLabel(session) : 'An agent';
  const modelName = session ? resolveModelName(session, agents, providers, storeModel) : null;
  const globalPermissionHidden = Boolean(sessionId && permissions[0]?.sessionID === sessionId);
  const globalQuestionHidden = Boolean(sessionId && questions[0]?.sessionID === sessionId);

  const [selections, setSelections] = useState<Record<number, string[]>>({});
  const [customText, setCustomText] = useState<Record<number, string>>({});

  useEffect(() => {
    setSelections({});
    setCustomText({});
  }, [question?.id]);

  if (!permission && !question) return null;

  const permissionTestId = globalPermissionHidden ? 'permission-toast' : 'inline-permission';
  const permissionAllowId = globalPermissionHidden ? 'permission-allow' : 'inline-permission-allow';
  const permissionDenyId = globalPermissionHidden ? 'permission-deny' : 'inline-permission-deny';
  const permissionAlwaysId = globalPermissionHidden ? 'permission-always' : 'inline-permission-always';
  const questionTestId = globalQuestionHidden ? 'question-toast' : 'inline-question';
  const questionSubmitId = globalQuestionHidden ? 'question-submit' : 'inline-question-submit';
  const questionRejectId = globalQuestionHidden ? 'question-reject' : 'inline-question-reject';

  const toggle = (index: number, label: string, multiple?: boolean) => {
    setSelections((previous) => {
      const current = previous[index] ?? [];
      if (multiple) {
        return {
          ...previous,
          [index]: current.includes(label)
            ? current.filter((entry) => entry !== label)
            : [...current, label],
        };
      }
      return { ...previous, [index]: current.includes(label) && current.length === 1 ? [] : [label] };
    });
  };

  const submitQuestion = () => {
    if (!question) return;
    const answers = question.questions.map((item, index) => {
      const selected = selections[index] ?? [];
      const custom = (customText[index] ?? '').trim();
      return custom ? [...selected, custom] : selected;
    });
    void answerQuestion(question.id, answers);
    setSelections({});
    setCustomText({});
  };

  return (
    <div className="os-inline-approvals">
      {permission && (
        <section
          className="os-approval-card is-permission"
          data-testid={permissionTestId}
          role="alertdialog"
          aria-label="Permission request"
        >
          <div className="os-approval-head">
            <span className="os-approval-icon" aria-hidden="true">
              <Icon name="shield" size={15} />
            </span>
            <span className="os-approval-title">
              {agentName} needs PERMISSION: {permission.permission}?
            </span>
            {modelName && <span className="os-approval-model">{modelName}</span>}
          </div>
          {permission.patterns.length > 0 && (
            <div className="os-approval-patterns">
              {permission.patterns.map((pattern, index) => (
                <code key={`${pattern}-${index}`}>{pattern}</code>
              ))}
            </div>
          )}
          <div className="os-approval-actions">
            <button
              type="button"
              className="os-button is-amber"
              data-testid={permissionAllowId}
              aria-label="Allow once"
              onClick={() => void approve(permission.id, 'once')}
            >
              Allow once
            </button>
            <button
              type="button"
              className="os-button"
              data-testid={permissionAlwaysId}
              aria-label="Always allow"
              onClick={() => void approve(permission.id, 'always')}
            >
              Always allow
            </button>
            <button
              type="button"
              className="os-button is-danger"
              data-testid={permissionDenyId}
              aria-label="Deny"
              onClick={() => void approve(permission.id, 'reject')}
            >
              Deny
            </button>
            <span className="os-approval-queue">
              QUEUE {permissions.length > 1 ? `1 / ${permissions.length}` : '1 / 1'}
            </span>
          </div>
        </section>
      )}

      {question && (
        <section
          className="os-approval-card is-question"
          data-testid={questionTestId}
          role="alertdialog"
          aria-label="Question"
        >
          <div className="os-approval-head">
            <span className="os-approval-icon" aria-hidden="true">
              <Icon name="question" size={15} />
            </span>
            <span className="os-approval-title">{agentName} asks:</span>
            <span className="os-approval-model">{question.questions.length} question{question.questions.length === 1 ? '' : 's'}</span>
          </div>
          <div className="os-question-list">
            {question.questions.map((item, questionIndex) => (
              <div className="os-question" key={questionIndex}>
                {item.header && <div className="os-question-header">{item.header}</div>}
                <div className="os-question-text">{item.question}</div>
                <div className="os-question-options">
                  {item.options.map((option) => {
                    const selected = (selections[questionIndex] ?? []).includes(option.label);
                    return (
                      <button
                        type="button"
                        key={option.label}
                        className={`os-button${selected ? ' is-selected' : ''}`}
                        title={option.description}
                        aria-pressed={selected}
                        onClick={() => toggle(questionIndex, option.label, item.multiple)}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                {item.custom !== false && (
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
              data-testid={questionSubmitId}
              aria-label="Submit answer"
              onClick={submitQuestion}
            >
              Submit
            </button>
            <button
              type="button"
              className="os-button"
              data-testid={questionRejectId}
              aria-label="Reject"
              onClick={() => void rejectQuestion(question.id)}
            >
              Skip
            </button>
            <span className="os-approval-queue">
              QUEUE {questions.length > 1 ? `1 / ${questions.length}` : '1 / 1'}
            </span>
          </div>
        </section>
      )}
    </div>
  );
}

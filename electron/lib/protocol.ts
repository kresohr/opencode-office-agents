/**
 * OpenCode v2 → v1 protocol adapter.
 *
 * The renderer and Zustand store speak the v1 API/event shapes. OpenCode 2.x
 * exposes a different API under `/api/*`, different event names, and different
 * message/session payloads. This module converts v2 payloads into the v1 shapes
 * the renderer already understands so the UI does not need a second data model.
 */
import type {
  AgentInfo,
  ChatMessage,
  EventEnvelope,
  MessagePart,
  OpencodeSession,
  ProvidersResponse,
  SkillInfo,
} from '../../src/shared/types';

type Rec = Record<string, unknown>;

export function isRecord(value: unknown): value is Rec {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function rec(value: unknown): Rec | undefined {
  return isRecord(value) ? value : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Flatten a v2 tool/message content value to display text. */
export function contentToText(content: unknown): string {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (typeof content === 'number' || typeof content === 'boolean') return String(content);
  if (Array.isArray(content)) {
    return content.map(contentToText).filter(Boolean).join('\n');
  }
  if (isRecord(content)) {
    if (typeof content.text === 'string') return content.text;
    if (typeof content.content === 'string') return content.content;
    if (typeof content.message === 'string') return content.message;
    try {
      return JSON.stringify(content);
    } catch {
      return '';
    }
  }
  return String(content);
}

/* ------------------------------- sessions -------------------------------- */

export function mapV2Session(session: Rec, workspace: string): OpencodeSession {
  const model = rec(session.model);
  const time = rec(session.time) ?? {};
  const id = text(session.id) ?? '';
  return {
    id,
    parentID: text(session.parentID),
    projectID: text(session.projectID),
    // v1 scopes sessions by `directory`; each v2 server is bound to one project.
    directory: workspace,
    title: text(session.title) ?? id,
    agent: text(session.agent),
    model: model
      ? {
          id: text(model.id) ?? text(model.modelID) ?? '',
          providerID: text(model.providerID) ?? '',
          variant: text(model.variant),
        }
      : undefined,
    cost: numberValue(session.cost),
    tokens: rec(session.tokens) as OpencodeSession['tokens'],
    time: {
      created: numberValue(time.created) ?? 0,
      updated: numberValue(time.updated) ?? numberValue(time.created) ?? 0,
      archived: numberValue(time.archived),
    },
  };
}

export function mapV2Sessions(data: unknown, workspace: string): OpencodeSession[] {
  return Array.isArray(data)
    ? data.filter(isRecord).map((session) => mapV2Session(session, workspace))
    : [];
}

export function mapV2SessionResponse(data: unknown, workspace: string): OpencodeSession | null {
  return isRecord(data) ? mapV2Session(data, workspace) : null;
}

export function mapV2Agents(data: unknown): AgentInfo[] {
  if (!Array.isArray(data)) return [];
  return data.filter(isRecord).map((agent) => {
    const model = rec(agent.model);
    return {
      name: String(agent.id ?? agent.name ?? 'agent'),
      description: text(agent.description),
      mode:
        agent.mode === 'primary' || agent.mode === 'subagent' || agent.mode === 'all'
          ? agent.mode
          : undefined,
      hidden: agent.hidden === true,
      model: model
        ? {
            providerID: text(model.providerID),
            modelID: text(model.id) ?? text(model.modelID),
          }
        : undefined,
    };
  });
}

/* -------------------------------- skills --------------------------------- */

export function mapV2Skills(data: unknown): SkillInfo[] {
  if (!Array.isArray(data)) return [];
  const skills: SkillInfo[] = [];
  for (const row of data) {
    if (!isRecord(row)) continue;
    const name = text(row.name);
    if (!name) continue;
    const skill: SkillInfo = { name };
    const description = text(row.description);
    if (description) skill.description = description;
    const location = text(row.location);
    if (location) skill.location = location;
    skills.push(skill);
  }
  return skills;
}

/* ------------------------------- providers ------------------------------- */

export function mapV2Providers(providersData: unknown, modelsData: unknown): ProvidersResponse {
  const providers = Array.isArray(providersData) ? providersData.filter(isRecord) : [];
  const models = Array.isArray(modelsData) ? modelsData.filter(isRecord) : [];
  const mappedProviders = providers.map((provider) => {
    const id = String(provider.id ?? '');
    const modelMap: Record<string, { id: string; name: string; limit?: { context?: number; output?: number } }> = {};
    for (const model of models) {
      if (String(model.providerID ?? '') !== id) continue;
      if (model.enabled === false) continue;
      const modelID = String(model.modelID ?? model.id ?? '');
      if (!modelID) continue;
      const limit = rec(model.limit);
      modelMap[modelID] = {
        id: modelID,
        name: text(model.name) ?? modelID,
        limit: limit
          ? { context: numberValue(limit.context), output: numberValue(limit.output) }
          : undefined,
      };
    }
    return { id, name: text(provider.name) ?? id, models: modelMap };
  });

  const defaults: Record<string, string> = {};
  for (const provider of mappedProviders) {
    const first = Object.keys(provider.models)[0];
    if (first) defaults[provider.id] = first;
  }
  return { providers: mappedProviders, default: defaults };
}

/* ------------------------------- filesystem ------------------------------ */

export interface WorkspaceFileLike {
  name: string;
  path: string;
  absolute: string;
  type: 'file' | 'directory';
  ignored: boolean;
}

export function mapV2FsEntries(data: unknown): WorkspaceFileLike[] {
  if (!Array.isArray(data)) return [];
  return data.filter(isRecord).map((entry) => {
    const raw = String(entry.path ?? '');
    const clean = raw.replace(/\/+$/, '');
    return {
      name: clean.split('/').pop() || raw,
      path: raw,
      absolute: raw,
      type: entry.type === 'directory' ? 'directory' : 'file',
      ignored: false,
    };
  });
}

export function mapV2FsPaths(data: unknown): string[] {
  if (!Array.isArray(data)) return [];
  return data
    .filter(isRecord)
    .map((entry) => String(entry.path ?? ''))
    .filter((path) => path.length > 0 && !path.endsWith('/'));
}

/* -------------------------------- messages ------------------------------- */

function mapToolState(state: Rec | undefined): Record<string, unknown> {
  const status = text(state?.status) ?? 'running';
  const input = rec(state?.input) ?? {};
  const output = contentToText(state?.content);
  if (status === 'completed' || status === 'success') {
    return { status: 'completed', input, output, metadata: state?.metadata };
  }
  if (status === 'error' || status === 'failed') {
    return {
      status: 'error',
      input,
      output: output || contentToText(state?.error),
      metadata: state?.metadata,
    };
  }
  return { status: 'running', input, metadata: state?.metadata };
}

function mapAssistantContent(content: Rec, index: number, messageID: string, ordinal = 0): MessagePart | null {
  const type = text(content.type);
  if (type === 'text') {
    return {
      id: `${messageID}:${ordinal}:text`,
      messageID,
      type: 'text',
      text: String(content.text ?? ''),
    };
  }
  if (type === 'reasoning') {
    return {
      id: `${messageID}:${ordinal}:reasoning`,
      messageID,
      type: 'reasoning',
      text: String(content.text ?? ''),
    };
  }
  if (type === 'tool') {
    const id = String(content.id ?? index);
    return {
      id: `tool:${id}`,
      messageID,
      type: 'tool',
      tool: String(content.name ?? 'tool'),
      state: mapToolState(rec(content.state)) as unknown as MessagePart['state'],
      time: rec(content.time),
    };
  }
  return null;
}

export function mapV2Message(message: Rec, sessionID: string): ChatMessage | null {
  const id = text(message.id);
  if (!id) return null;
  const type = text(message.type);
  const time = rec(message.time);
  if (type === 'user') {
    return {
      id,
      sessionID,
      role: 'user',
      time,
      parts: [
        {
          id: `${id}:text`,
          messageID: id,
          sessionID,
          type: 'text',
          text: String(message.text ?? ''),
        },
      ],
    };
  }
  if (type === 'assistant') {
    const content = Array.isArray(message.content) ? message.content.filter(isRecord) : [];
    let textOrdinal = 0;
    let reasoningOrdinal = 0;
    const parts = content
      .map((part, index) => {
        const ordinal =
          part.type === 'text' ? textOrdinal++ : part.type === 'reasoning' ? reasoningOrdinal++ : 0;
        return mapAssistantContent(part, index, id, ordinal);
      })
      .filter((part): part is MessagePart => Boolean(part));
    return {
      id,
      sessionID,
      role: 'assistant',
      time,
      parts,
      tokens: message.tokens,
      cost: message.cost,
      agent: message.agent,
      model: message.model,
    } as ChatMessage;
  }
  if (type === 'idle') return null;
  const value =
    type === 'shell'
      ? `$ ${message.command ?? ''}\n${contentToText(message.output)}`
      : String(message.text ?? message.description ?? type ?? '');
  if (!value.trim()) return null;
  return {
    id,
    sessionID,
    role: type === 'synthetic' ? 'user' : 'assistant',
    time,
    parts: [
      {
        id: `${id}:text`,
        messageID: id,
        sessionID,
        type: 'text',
        text: value,
      },
    ],
  };
}

export function mapV2Messages(data: unknown, sessionID: string): ChatMessage[] {
  if (!Array.isArray(data)) return [];
  // v2 lists newest-first; the terminal renders oldest-first.
  return data
    .filter(isRecord)
    .map((message) => mapV2Message(message, sessionID))
    .filter((message): message is ChatMessage => Boolean(message))
    .reverse();
}

/* -------------------------------- prompts -------------------------------- */

export interface V2PromptPayload {
  text: string;
  files?: Array<{ uri: string; name?: string }>;
}

export function mapV2PromptBody(body: Rec): V2PromptPayload {
  const parts = Array.isArray(body.parts) ? body.parts.filter(isRecord) : [];
  const promptText = parts
    .filter((part) => part.type === 'text')
    .map((part) => String(part.text ?? ''))
    .join('\n');
  const files = parts
    .filter((part) => part.type === 'file')
    .map((part) => ({ uri: String(part.url ?? ''), name: text(part.filename) }))
    .filter((file) => file.uri.length > 0);
  return files.length > 0 ? { text: promptText, files } : { text: promptText };
}

/* --------------------------------- events -------------------------------- */

export interface V2EventState {
  text: Map<string, string>;
  reasoning: Map<string, string>;
  tools: Map<string, string>;
  toolInput: Map<string, Record<string, unknown>>;
}

export function createV2EventState(): V2EventState {
  return { text: new Map(), reasoning: new Map(), tools: new Map(), toolInput: new Map() };
}

export function adaptV2Event(event: Rec, workspace: string, state: V2EventState): EventEnvelope[] {
  const type = text(event.type) ?? '';
  const data = rec(event.data) ?? {};
  const created = numberValue(event.created) ?? Date.now();
  const sessionID = text(data.sessionID);
  const messageID = text(data.assistantMessageID) ?? text(data.messageID);
  const out: EventEnvelope[] = [];
  const push = (eventType: string, properties: Rec): void => {
    out.push({ type: eventType, properties } as EventEnvelope);
  };

  switch (type) {
    case 'session.created': {
      if (sessionID) {
        push('session.created', {
          info: {
            id: sessionID,
            title: text(data.title),
            agent: text(data.agent),
            directory: workspace,
            time: { created, updated: created },
          },
        });
      }
      break;
    }
    case 'session.renamed': {
      if (sessionID) push('session.updated', { info: { id: sessionID, title: text(data.title) } });
      break;
    }
    case 'session.agent.selected': {
      if (sessionID) push('session.updated', { info: { id: sessionID, agent: text(data.agent) } });
      break;
    }
    case 'session.model.selected': {
      const model = rec(data.model);
      if (sessionID && model) {
        push('session.updated', {
          info: {
            id: sessionID,
            model: {
              id: text(model.id) ?? '',
              providerID: text(model.providerID) ?? '',
              variant: text(model.variant),
            },
          },
        });
      }
      break;
    }
    case 'session.deleted': {
      if (sessionID) push('session.deleted', { info: { id: sessionID } });
      break;
    }
    case 'model.updated':
    case 'provider.updated':
    case 'agent.updated': {
      push('catalog.updated', {});
      break;
    }
    case 'session.inbox.enqueued': {
      const item = rec(data.item);
      const inboxID = text(item?.id) ?? text(data.inboxID);
      const itemPayload = rec(item?.payload);
      if (sessionID && item?.type === 'user' && inboxID) {
        push('message.updated', {
          info: {
            id: inboxID,
            sessionID,
            role: 'user',
            time: { created },
            parts: [
              {
                id: `${inboxID}:text`,
                messageID: inboxID,
                sessionID,
                type: 'text',
                text: String(itemPayload?.text ?? ''),
              },
            ],
          },
        });
      }
      break;
    }
    case 'session.execution.started': {
      if (sessionID) push('session.status', { sessionID, status: { type: 'busy' } });
      break;
    }
    case 'session.execution.succeeded':
    case 'session.execution.failed':
    case 'session.execution.interrupted': {
      if (sessionID) push('session.status', { sessionID, status: { type: 'idle' } });
      break;
    }
    case 'session.status': {
      if (sessionID && isRecord(data.status)) push('session.status', { sessionID, status: data.status });
      break;
    }
    case 'session.idle': {
      if (sessionID) push('session.idle', { sessionID });
      break;
    }
    case 'session.text.started': {
      if (sessionID && messageID) {
        const key = `${messageID}:${numberValue(data.ordinal) ?? 0}`;
        state.text.set(key, '');
        push('message.updated', {
          info: { id: messageID, sessionID, role: 'assistant', time: { created } },
        });
        push('message.part.updated', {
          part: {
            id: `${key}:text`,
            messageID,
            sessionID,
            type: 'text',
            text: '',
          },
        });
      }
      break;
    }
    case 'session.text.delta':
    case 'session.text.ended': {
      if (sessionID && messageID) {
        const key = `${messageID}:${numberValue(data.ordinal) ?? 0}`;
        const value =
          type === 'session.text.ended'
            ? String(data.text ?? '')
            : `${state.text.get(key) ?? ''}${String(data.delta ?? '')}`;
        state.text.set(key, value);
        push('message.part.updated', {
          part: { id: `${key}:text`, messageID, sessionID, type: 'text', text: value },
        });
      }
      break;
    }
    case 'session.reasoning.started': {
      if (sessionID && messageID) {
        const key = `${messageID}:${numberValue(data.ordinal) ?? 0}`;
        state.reasoning.set(key, '');
        push('message.part.updated', {
          part: { id: `${key}:reasoning`, messageID, sessionID, type: 'reasoning', text: '' },
        });
      }
      break;
    }
    case 'session.reasoning.delta':
    case 'session.reasoning.ended': {
      if (sessionID && messageID) {
        const key = `${messageID}:${numberValue(data.ordinal) ?? 0}`;
        const value =
          type === 'session.reasoning.ended'
            ? String(data.text ?? '')
            : `${state.reasoning.get(key) ?? ''}${String(data.delta ?? '')}`;
        state.reasoning.set(key, value);
        push('message.part.updated', {
          part: { id: `${key}:reasoning`, messageID, sessionID, type: 'reasoning', text: value },
        });
      }
      break;
    }
    case 'session.tool.input.started': {
      const toolID = text(data.id);
      const name = text(data.name) ?? 'tool';
      if (toolID) state.tools.set(toolID, name);
      if (sessionID && messageID && toolID) {
        push('message.updated', {
          info: { id: messageID, sessionID, role: 'assistant', time: { created } },
        });
        push('message.part.updated', {
          part: {
            id: `tool:${toolID}`,
            messageID,
            sessionID,
            type: 'tool',
            tool: name,
            state: { status: 'running', input: {} },
          },
        });
      }
      break;
    }
    case 'session.tool.input.ended': {
      const toolID = text(data.id);
      if (toolID) {
        let input: Rec = {};
        try {
          const parsed = JSON.parse(String(data.text ?? '{}'));
          if (isRecord(parsed)) input = parsed;
        } catch {
          /* keep the partial input empty */
        }
        state.toolInput.set(toolID, input);
        push('message.part.updated', {
          part: {
            id: `tool:${toolID}`,
            messageID,
            sessionID,
            type: 'tool',
            tool: state.tools.get(toolID) ?? 'tool',
            state: { status: 'running', input },
          },
        });
      }
      break;
    }
    case 'session.tool.called': {
      const toolID = text(data.id);
      const input = rec(data.input) ?? {};
      if (toolID) {
        state.toolInput.set(toolID, input);
        push('message.part.updated', {
          part: {
            id: `tool:${toolID}`,
            messageID,
            sessionID,
            type: 'tool',
            tool: state.tools.get(toolID) ?? 'tool',
            state: { status: 'running', input },
          },
        });
      }
      break;
    }
    case 'session.tool.success': {
      const toolID = text(data.id);
      if (toolID) {
        push('message.part.updated', {
          part: {
            id: `tool:${toolID}`,
            messageID,
            sessionID,
            type: 'tool',
            tool: state.tools.get(toolID) ?? 'tool',
            state: {
              status: 'completed',
              input: state.toolInput.get(toolID) ?? {},
              output: contentToText(data.content),
              metadata: data.metadata,
            },
          },
        });
      }
      break;
    }
    case 'session.tool.failed': {
      const toolID = text(data.id);
      if (toolID) {
        push('message.part.updated', {
          part: {
            id: `tool:${toolID}`,
            messageID,
            sessionID,
            type: 'tool',
            tool: state.tools.get(toolID) ?? 'tool',
            state: {
              status: 'error',
              input: state.toolInput.get(toolID) ?? {},
              output: contentToText(data.error) || contentToText(data.content),
            },
          },
        });
      }
      break;
    }
    case 'permission.asked': {
      const id = text(data.id);
      const sid = text(data.sessionID);
      if (id && sid) {
        push('permission.asked', {
          permission: {
            id,
            sessionID: sid,
            permission: text(data.action) ?? 'access',
            patterns: Array.isArray(data.resources) ? data.resources : [],
            always: Array.isArray(data.save) ? data.save : [],
            metadata: rec(data.metadata) ?? {},
          },
        });
      }
      break;
    }
    case 'permission.replied': {
      const requestID = text(data.requestID) ?? text(data.id);
      if (requestID) push('permission.replied', { requestID });
      break;
    }
    case 'form.created': {
      const form = rec(data.form) ?? data;
      const formID = text(form.id);
      const sid = text(form.sessionID);
      if (formID && sid) {
        const fields = Array.isArray(form.fields) ? form.fields.filter(isRecord) : [];
        const questions = fields.map((field) => {
          const options = Array.isArray(field.options)
            ? field.options.filter(isRecord).map((option) => ({
                label: String(option.label ?? option.value ?? ''),
                description: text(option.description) ?? '',
              }))
            : [];
          return {
            question: text(field.title) ?? text(field.key) ?? 'Question',
            header: text(form.title) ?? 'Question',
            options,
            multiple: field.type === 'multiselect',
            custom: field.custom === true || (field.type === 'string' && options.length === 0),
          };
        });
        push('question.asked', { question: { id: formID, sessionID: sid, questions } });
      }
      break;
    }
    case 'form.replied':
    case 'form.cancelled': {
      const id = text(data.id);
      if (id) push(type === 'form.replied' ? 'question.replied' : 'question.rejected', { requestID: id });
      break;
    }
    default:
      break;
  }
  return out;
}

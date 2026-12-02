import { Router, type Request, type Response } from 'express';
import { ZodError } from 'zod';
import type { AppConfig } from '../config.js';
import type { DbInstance } from '../db/database.js';
import { getRawSettings } from '../db/mappers.js';
import { DomainError } from '../domain/errors.js';
import { safeEqual } from '../middleware/auth.js';
import { MCP_RESOURCES, MCP_TOOLS, readMcpResource } from './tools.js';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

const TOOLS_BY_NAME = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]));

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (token) return token;
  }
  const apiKeyHeader = req.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim()) {
    return apiKeyHeader.trim();
  }
  return null;
}

function negotiateProtocolVersion(requested: unknown): string {
  if (
    typeof requested === 'string' &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

function formatToolErrorMessage(err: unknown): string {
  if (err instanceof ZodError) {
    return err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
  }
  if (err instanceof DomainError) {
    return `${err.code}: ${err.message}`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unknown error';
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

function handleJsonRpcMessage(
  msg: unknown,
  db: DbInstance,
  config: AppConfig
): { response: JsonRpcResponse | null; negotiatedVersion?: string } {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return { response: rpcError(null, -32600, 'Invalid Request') };
  }

  const req = msg as JsonRpcRequest;
  const hasId = Object.prototype.hasOwnProperty.call(req, 'id') && req.id !== undefined;
  const validId =
    req.id === null || typeof req.id === 'string' || typeof req.id === 'number'
      ? (req.id as string | number | null)
      : null;

  if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return { response: rpcError(hasId ? validId : null, -32600, 'Invalid Request') };
  }

  // JSON-RPC notifications have no id and must not receive a response payload
  if (!hasId) {
    return { response: null };
  }

  const params = req.params && typeof req.params === 'object' ? req.params : {};

  switch (req.method) {
    case 'initialize': {
      const protocolVersion = negotiateProtocolVersion(params.protocolVersion);
      return {
        negotiatedVersion: protocolVersion,
        response: {
          jsonrpc: '2.0',
          id: validId,
          result: {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: 'solo-sprints',
              title: 'Solo Sprints MCP',
              version: '1.0.0',
            },
            instructions:
              'Manage Solo Sprints goals, projects, milestones, fine-grained tasks, sidequests, and rituals. Call get_workspace_overview first to discover existing IDs and names.',
          },
        },
      };
    }

    case 'ping':
      return { response: { jsonrpc: '2.0', id: validId, result: {} } };

    case 'tools/list':
      return {
        response: {
          jsonrpc: '2.0',
          id: validId,
          result: {
            tools: MCP_TOOLS.map(({ name, description, inputSchema, annotations }) => ({
              name,
              description,
              inputSchema,
              ...(annotations ? { annotations } : {}),
            })),
          },
        },
      };

    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      const tool = TOOLS_BY_NAME.get(name);
      if (!tool) {
        return {
          response: rpcError(validId, -32602, `Unknown tool: ${name}`),
        };
      }
      try {
        const result = tool.handler(db, config, params.arguments ?? {});
        return {
          response: {
            jsonrpc: '2.0',
            id: validId,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(result, null, 2),
                },
              ],
            },
          },
        };
      } catch (err) {
        return {
          response: {
            jsonrpc: '2.0',
            id: validId,
            result: {
              content: [
                {
                  type: 'text',
                  text: `Error: ${formatToolErrorMessage(err)}`,
                },
              ],
              isError: true,
            },
          },
        };
      }
    }

    case 'resources/list':
      return {
        response: {
          jsonrpc: '2.0',
          id: validId,
          result: { resources: MCP_RESOURCES },
        },
      };

    case 'resources/templates/list':
      return {
        response: {
          jsonrpc: '2.0',
          id: validId,
          result: { resourceTemplates: [] },
        },
      };

    case 'resources/read': {
      const uri = typeof params.uri === 'string' ? params.uri : '';
      try {
        const data = readMcpResource(db, uri);
        return {
          response: {
            jsonrpc: '2.0',
            id: validId,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(data, null, 2),
                },
              ],
            },
          },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : `Unknown resource: ${uri}`;
        return { response: rpcError(validId, -32602, msg) };
      }
    }

    case 'prompts/list':
      return {
        response: {
          jsonrpc: '2.0',
          id: validId,
          result: { prompts: [] },
        },
      };

    default:
      return {
        response: rpcError(validId, -32601, `Method not found: ${req.method}`),
      };
  }
}

export function createMcpRouter(db: DbInstance, config: AppConfig): Router {
  const router = Router();

  // Require valid Solo Sprints Bearer apiToken (or X-API-Key) on all MCP transport methods
  router.use((req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    const token = extractToken(req);
    const settings = getRawSettings(db);
    if (!token || !settings?.apiToken || !safeEqual(token, settings.apiToken)) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="Solo Sprints MCP"');
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message: 'Unauthorized. Provide Authorization: Bearer <apiToken> from Solo Sprints Settings.',
        },
      });
      return;
    }
    next();
  });

  router.get('/', (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST, DELETE, OPTIONS');
    res.status(405).json({
      error: 'METHOD_NOT_ALLOWED',
      message: 'Solo Sprints MCP server uses stateless Streamable HTTP via POST /mcp.',
    });
  });

  router.delete('/', (_req: Request, res: Response) => {
    res.status(204).end();
  });

  router.post('/', (req: Request, res: Response) => {
    const headerVersion = req.header('MCP-Protocol-Version');
    const body = req.body;

    if (Array.isArray(body)) {
      if (body.length === 0) {
        res
          .status(400)
          .type('application/json; charset=utf-8')
          .json(rpcError(null, -32600, 'Invalid Request: empty batch'));
        return;
      }

      const responses: JsonRpcResponse[] = [];
      let negotiatedVersion: string | undefined;
      for (const item of body) {
        const outcome = handleJsonRpcMessage(item, db, config);
        if (outcome.negotiatedVersion) negotiatedVersion = outcome.negotiatedVersion;
        if (outcome.response) responses.push(outcome.response);
      }

      const protocolHeader = negotiateProtocolVersion(negotiatedVersion || headerVersion);
      res.setHeader('MCP-Protocol-Version', protocolHeader);

      if (responses.length === 0) {
        res.status(202).end();
        return;
      }

      res.type('application/json; charset=utf-8').json(responses);
      return;
    }

    if (!body || typeof body !== 'object') {
      res
        .status(400)
        .type('application/json; charset=utf-8')
        .json(rpcError(null, -32600, 'Invalid Request: JSON-RPC object expected'));
      return;
    }

    const outcome = handleJsonRpcMessage(body, db, config);
    const protocolHeader = negotiateProtocolVersion(outcome.negotiatedVersion || headerVersion);
    res.setHeader('MCP-Protocol-Version', protocolHeader);

    if (!outcome.response) {
      res.status(202).end();
      return;
    }

    res.type('application/json; charset=utf-8').json(outcome.response);
  });

  return router;
}

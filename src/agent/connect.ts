import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createServer } from '../server.js';

/** Shows the server's approval request to the person and returns their answer. */
export type Approver = (message: string) => Promise<boolean>;

export interface ConnectOptions {
  /** Without an approver the client declares no elicitation support, so the server creates no tag. */
  approve?: Approver;
  now?: () => Date;
}

export interface InProcessConnection {
  client: Client;
  close(): Promise<void>;
}

/**
 * Runs the release-copilot server in this process and connects an MCP client to it. The agent
 * reaches the tools only through MCP, so the server's approval gate applies to it as to any client:
 * the approval request goes to the person through `approve`, never to the model.
 */
export async function connectInProcess(options: ConnectOptions = {}): Promise<InProcessConnection> {
  const server = createServer(options.now ? { now: options.now } : {});
  const approve = options.approve;
  const client = new Client(
    { name: 'release-copilot-agent', version: '0.1.0' },
    { capabilities: approve ? { elicitation: { form: {} } } : {} },
  );
  if (approve) {
    client.setRequestHandler(ElicitRequestSchema, async (request) =>
      (await approve(request.params.message))
        ? { action: 'accept', content: { approve: true } }
        : { action: 'decline' },
    );
  }

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

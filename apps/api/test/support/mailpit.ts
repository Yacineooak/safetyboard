import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

import { MAILPIT_IMAGE } from './images.js';

export interface CaughtMessage {
  readonly to: string[];
  readonly subject: string;
  readonly text: string;
}

export interface MailpitFixture {
  readonly container: StartedTestContainer;
  /** For SMTP_URL. */
  readonly smtpUrl: string;
  /** Every message caught so far, oldest first, with its plain-text body. */
  messages(): Promise<CaughtMessage[]>;
  clear(): Promise<void>;
}

/** Mailpit, the compose image: an SMTP server that keeps what it receives, and an HTTP API. */
export async function startMailpit(): Promise<MailpitFixture> {
  const container = await new GenericContainer(MAILPIT_IMAGE)
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forHttp('/readyz', 8025).forStatusCode(200))
    .start();
  const api = `http://${container.getHost()}:${String(container.getMappedPort(8025))}/api/v1`;

  return {
    container,
    smtpUrl: `smtp://${container.getHost()}:${String(container.getMappedPort(1025))}`,
    messages: async () => {
      const list = (await (await fetch(`${api}/messages?limit=500`)).json()) as {
        messages: { ID: string; Subject: string; To: { Address: string }[] }[];
      };
      const messages = await Promise.all(
        list.messages.map(async (message) => {
          const full = (await (await fetch(`${api}/message/${message.ID}`)).json()) as {
            Text: string;
          };
          return {
            to: message.To.map((recipient) => recipient.Address),
            subject: message.Subject,
            text: full.Text,
          };
        }),
      );
      // Mailpit lists newest first.
      return messages.reverse();
    },
    clear: async () => {
      await fetch(`${api}/messages`, { method: 'DELETE' });
    },
  };
}

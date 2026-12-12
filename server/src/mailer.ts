// Login-code email: SMTP (e.g. Gmail with an app password: free, no domain
// needed) or Resend's HTTP API in production, an in-memory outbox in
// development and tests (DEV_OUTBOX=1).
import nodemailer from 'nodemailer';
import type { ServerConfig } from './config';

export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}

export class OutboxMailer implements Mailer {
  readonly sent: { to: string; subject: string; text: string; at: number }[] = [];

  async send(to: string, subject: string, text: string): Promise<void> {
    this.sent.push({ to, subject, text, at: Date.now() });
    if (this.sent.length > 200) this.sent.shift();
  }
}

export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async send(to: string, subject: string, text: string): Promise<void> {
    const res = await this.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: this.from, to: [to], subject, text }),
    });
    if (!res.ok) throw new Error(`Email send failed (${res.status})`);
  }
}

/** The part of a nodemailer transport the mailer uses (tests pass a fake). */
export interface SmtpTransport {
  sendMail(message: { from: string; to: string; subject: string; text: string }): Promise<unknown>;
}

export class SmtpMailer implements Mailer {
  private readonly transport: SmtpTransport;

  /** url: smtps://user:password@host:465 (user and password URL-encoded). */
  constructor(url: string, private readonly from: string, transport?: SmtpTransport) {
    this.transport = transport ?? nodemailer.createTransport(url);
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    await this.transport.sendMail({ from: this.from, to, subject, text });
  }
}

/** The mailer the configuration asks for: dev outbox, else SMTP, else Resend, else the outbox. */
export function mailerFor(config: ServerConfig): Mailer {
  if (config.devOutbox) return new OutboxMailer();
  if (config.mail.smtpUrl) return new SmtpMailer(config.mail.smtpUrl, config.mail.from);
  if (config.mail.resendApiKey) return new ResendMailer(config.mail.resendApiKey, config.mail.from);
  return new OutboxMailer();
}

import { loadConfig } from '../config';
import { OutboxMailer, ResendMailer, SmtpMailer, mailerFor } from '../mailer';

describe('sign-in email', () => {
  it('SMTP (e.g. Gmail with an app password) sends the code from MAIL_FROM', async () => {
    const sent: any[] = [];
    const mailer = new SmtpMailer('smtps://me%40gmail.com:abcdabcdabcdabcd@smtp.gmail.com:465', 'Translucent <me@gmail.com>', { sendMail: async (m: any) => (sent.push(m), { accepted: [m.to] }) });
    await mailer.send('fan@example.com', 'Your sign-in code: 123456', 'Your code is 123456.');
    expect(sent).toEqual([{ from: 'Translucent <me@gmail.com>', to: 'fan@example.com', subject: 'Your sign-in code: 123456', text: 'Your code is 123456.' }]);
  });

  it('an SMTP failure rejects, so the server can say the email failed', async () => {
    const mailer = new SmtpMailer('smtps://x:y@smtp.gmail.com:465', 'a@b.co', { sendMail: async () => { throw new Error('535 auth failed'); } });
    await expect(mailer.send('fan@example.com', 's', 't')).rejects.toThrow(/535/);
  });

  it('SMTP_URL wins over Resend; the dev outbox wins over both; otherwise the outbox', () => {
    expect(mailerFor(loadConfig({ SMTP_URL: 'smtps://u:p@smtp.gmail.com:465', RESEND_API_KEY: 're_x' }))).toBeInstanceOf(SmtpMailer);
    expect(mailerFor(loadConfig({ RESEND_API_KEY: 're_x' }))).toBeInstanceOf(ResendMailer);
    expect(mailerFor(loadConfig({ SMTP_URL: 'smtps://u:p@smtp.gmail.com:465', DEV_OUTBOX: '1' }))).toBeInstanceOf(OutboxMailer);
    expect(mailerFor(loadConfig({}))).toBeInstanceOf(OutboxMailer);
  });

  it('SMTP_URL is read from the environment', () => {
    expect(loadConfig({ SMTP_URL: 'smtps://u:p@smtp.gmail.com:465' }).mail.smtpUrl).toBe('smtps://u:p@smtp.gmail.com:465');
    expect(loadConfig({}).mail.smtpUrl).toBeUndefined();
  });
});

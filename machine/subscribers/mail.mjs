/**
 * Sends through Oracle Email Delivery as status@zivyaa.co.in, with the credential made for the status page alone (Works:
 * deploy/scripts/vm-status-mail.sh; here in /etc/zivyaa-status/mail.env). SMTP on 587 with STARTTLS required.
 * The log never names an address: it says how many were sent and how many failed.
 */
import nodemailer from 'nodemailer';

export function mailer(env) {
  for (const k of ['STATUS_SMTP_HOST', 'STATUS_SMTP_USER', 'STATUS_SMTP_PASSWORD', 'STATUS_MAIL_FROM', 'STATUS_LINK_SECRET']) {
    if (!env[k]) throw new Error(`${k} is missing from /etc/zivyaa-status/mail.env`);
  }
  const transport = nodemailer.createTransport({
    host: env.STATUS_SMTP_HOST, port: Number(env.STATUS_SMTP_PORT || 587), secure: false, requireTLS: true,
    pool: true, maxConnections: 2, auth: { user: env.STATUS_SMTP_USER, pass: env.STATUS_SMTP_PASSWORD },
  });
  const from = { name: 'Zivyaa Status', address: env.STATUS_MAIL_FROM };
  return {
    send: (m) => transport.sendMail({ from, ...m }),
    close: () => transport.close(),
  };
}

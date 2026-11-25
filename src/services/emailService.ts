import nodemailer from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';

const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: process.env.EMAIL_PORT ? Number(process.env.EMAIL_PORT) : undefined,
  secure: false, // true for port 465, false for other ports (usually starttls)
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
  tls: {
    rejectUnauthorized: false, // Helps with some shared hosts that fail certificate checks
  },
});

export interface SendEmailOptions {
  /** Recipient */
  to: string;
  /** Subject line */
  subject: string;
  /** Plain text body */
  text: string;
  /** Optional HTML body */
  html?: string;
  /** Optional nodemailer attachments (e.g. { filename, path } or { filename, content }) */
  attachments?: Mail.Attachment[];
}

/**
 * Sends a generic e-mail.
 * Never throws: returns false on failure so a mail outage does not break
 * the caller's flow (e.g. user registration).
 */
export const sendEmail = async ({
  to,
  subject,
  text,
  html,
  attachments,
}: SendEmailOptions): Promise<SMTPTransport.SentMessageInfo | false> => {
  try {
    const info = await transporter.sendMail({
      from: process.env.EMAIL_FROM, // Ex: '"Tech-S" <no-reply@techs.com>'
      to,
      subject,
      text,
      html: html || text, // Falls back to plain text when no HTML is provided
      attachments,
    });

    console.log('Message sent: %s', info.messageId);
    return info;
  } catch (error) {
    console.error('Error sending email:', error);
    return false;
  }
};

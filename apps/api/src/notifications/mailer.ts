import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';

import { APP_CONFIG } from '../config/config.module.js';
import type { WorkerConfig } from '../config/env.js';
import type { ReminderEmail } from './overdue-reminders.js';

/** SMTP delivery for the worker (Mailpit locally). Plain-text messages only. */
@Injectable()
export class Mailer implements OnApplicationShutdown {
  private readonly transport: Transporter;

  constructor(@Inject(APP_CONFIG) private readonly config: WorkerConfig) {
    this.transport = createTransport(config.mail.url);
  }

  async send(email: ReminderEmail): Promise<void> {
    await this.transport.sendMail({
      from: this.config.mail.from,
      to: email.to,
      subject: email.subject,
      text: email.text,
    });
  }

  onApplicationShutdown(): void {
    this.transport.close();
  }
}

// Replaceable mail provider. The sender depends only on this interface, so changing
// provider means writing one more adapter and changing one line in index.ts.
export type OutgoingEmail = { to: string; subject: string; text: string; html: string; idempotencyKey: string };
export type SendResult = { ok: true } | { ok: false; permanent: boolean; error: string };
export interface EmailProvider { send(message: OutgoingEmail): Promise<SendResult>; }

export function resendProvider(apiKey: string, from: string, replyTo?: string, fetcher: typeof fetch = fetch): EmailProvider {
  return {
    async send(message) {
      let response: Response;
      try {
        response = await fetcher('https://api.resend.com/emails', {
          method: 'POST',
          headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', 'idempotency-key': message.idempotencyKey },
          body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text, html: message.html, ...(replyTo ? { reply_to: replyTo } : {}) }),
          signal: AbortSignal.timeout(15000),
        });
      } catch { return { ok: false, permanent: false, error: 'network error' }; }
      if (response.ok) return { ok: true };
      // 429 and 5xx are transient; other 4xx (bad address, rejected sender) will not succeed on retry.
      const transient = response.status === 429 || response.status >= 500 || response.status === 408;
      return { ok: false, permanent: !transient, error: `provider status ${response.status}` };
    },
  };
}

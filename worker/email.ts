// The email someone signs in with: a code to type in where they asked for it, and a link for any
// other device. (An app installed on an iPhone needs the code: a link opens in Safari, which shares
// nothing with it.) Sent by Cloudflare's Email Service through the EMAIL binding; see the README for
// what has to be set up, and to whom it can send.

/** Sent; `not-yet`: Cloudflare may not send to this address (yet); `later`: something else went wrong. */
export type SendResult = 'sent' | 'not-yet' | 'later';

/** Something to set up in Cloudflare first (the domain, or the plan: the free one only sends to verified addresses), or an address blocked after bouncing. */
const NOT_YET = new Set([
  'E_RECIPIENT_NOT_ALLOWED',
  'E_RECIPIENT_PLAN_RESTRICTED',
  'E_RECIPIENT_SUPPRESSED',
  'E_SENDER_DOMAIN_NOT_AVAILABLE',
  'E_SENDER_DOMAIN_NOT_CONFIGURED',
  'E_EMAIL_SENDING_NOT_READY',
]);

const TEXT = {
  en: {
    subject: (code: string) => `Your sign-in code: ${code}`,
    type: 'Type this code in where you asked for it:',
    link: 'Or open this link on the device you want to sign in on:',
    button: 'Sign in with the link',
    note: 'Both work once, for 20 minutes. If you didn\'t ask for this, you can ignore it: nobody gets in without this email.',
  },
  es: {
    subject: (code: string) => `Tu código de acceso: ${code}`,
    type: 'Escribe este código donde lo pediste:',
    link: 'O abre este enlace en el dispositivo en el que quieras entrar:',
    button: 'Entrar con el enlace',
    note: 'Ambos sirven una vez, durante 20 minutos. Si no lo has pedido tú, puedes ignorarlo: nadie entra sin este correo.',
  },
};

/** "12345678" as "1234 5678": easier to read across. */
const spaced = (digits: string) => `${digits.slice(0, 4)} ${digits.slice(4)}`;

export function signInEmail(digits: string, link: string, lang: 'en' | 'es') {
  const t = TEXT[lang];
  const code = spaced(digits);
  const p = 'margin:0 0 16px;font:16px/1.5 Georgia,serif;color:#2a1b0e';
  return {
    subject: t.subject(code),
    text: `${t.type}\n\n${code}\n\n${t.link}\n${link}\n\n${t.note}\n`,
    html: `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px 12px;background:#e9d6ad">
<div style="max-width:440px;margin:0 auto;padding:28px 24px;background:#f8eed3;border:1px solid #b99b63;border-radius:6px">
<p style="${p}">${t.type}</p>
<p style="margin:0 0 24px;font:bold 34px/1.2 Menlo,Consolas,monospace;letter-spacing:2px;text-align:center;color:#8a2617">${code}</p>
<p style="${p}">${t.link}</p>
<p style="margin:0 0 24px;text-align:center"><a href="${link}" style="display:inline-block;padding:12px 22px;background:#8a2617;color:#fff6de;font:bold 16px Georgia,serif;text-decoration:none;border-radius:4px">${t.button}</a></p>
<p style="margin:0;font:14px/1.5 Georgia,serif;color:#6b5231">${t.note}</p>
</div></body></html>`,
  };
}

export async function sendSignInEmail(env: Env, to: string, mail: ReturnType<typeof signInEmail>): Promise<SendResult> {
  try {
    await env.EMAIL.send({ to, from: { email: env.EMAIL_FROM, name: 'dnd' }, ...mail });
    return 'sent';
  } catch (err) {
    // (only the code: the message may hold the address)
    const code = String((err as { code?: unknown }).code ?? (err as Error).name);
    console.error('sign-in email not sent', code);
    return NOT_YET.has(code) ? 'not-yet' : 'later';
  }
}

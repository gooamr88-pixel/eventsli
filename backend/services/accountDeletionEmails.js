const { send, escapeHtml } = require('./emailService');
const T = require('./emailTemplates');

/**
 * The code that proves it is you before an account is deleted (2026-12-04).
 * The subject leads with the code (a phone's notification shows it) and the
 * body says plainly what it is for, so a code nobody asked for is a warning
 * rather than a puzzle.
 */
async function sendAccountDeletionCode({ to, name, code, minutes }) {
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  const mins = Number(minutes) || 10;
  return send({
    to,
    subject: `${code} is your code to delete your Eventsli account`,
    html: T.layout({
      title: 'Confirm deleting your account',
      preheader: `Your code is ${spaced}. It expires in ${mins} minutes.`,
      reason: 'You are receiving this because someone signed in to your Eventsli account asked to delete it.',
      body: `
        ${T.p(`Hi ${escapeHtml(name || 'there')},`)}
        ${T.p('Enter this code to confirm that you want to delete your Eventsli account:')}
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 18px">
          <tr><td align="center" style="padding:16px;background-color:${T.SUNKEN};border:1px solid ${T.LINE};border-radius:12px">
            <span style="font-family:${T.MONO};font-size:30px;font-weight:700;letter-spacing:8px;color:${T.INK}">${escapeHtml(spaced)}</span>
          </td></tr>
        </table>
        ${T.p(`The code expires in ${mins} minutes. Nothing is deleted until it is entered and the deletion is confirmed.`, { small: true, color: T.MUTED })}
        ${T.p('If you did not ask for this, someone may be signed in to your account: change your password and sign out of every device from Account › Sign-in &amp; security. Do not share this code.', { small: true, color: T.MUTED })}`,
    }),
  });
}

module.exports = { sendAccountDeletionCode };

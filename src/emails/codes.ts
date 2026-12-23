// The emails that carry a code. Colours follow the app (ui/theme/Color.kt).
// Email apps drop <style> blocks, web fonts and remote pictures, so it uses tables, inline styles and system fonts only.

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const SANS = "Poppins, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const SERIF = "Fraunces, Georgia, 'Times New Roman', serif"

interface CodeEmail {
    subject: string
    preview: string
    title: string
    // Follows "Hello name,"
    intro: string
    ignore: string
}

const codeEmail = (username: string, code: string, { subject, preview, title, intro, ignore }: CodeEmail) => ({
    subject,
    text: `Hello ${username}, ${intro}\n\n${code}\n\nThe code works for 15 minutes.\n\n${ignore}\n\nThe Easy Kitchen team`,
    html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${subject}</title>
</head>
<body style="margin:0;padding:0;background-color:#fff8ee;">
  <div style="display:none;max-height:0;overflow:hidden;">${preview}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fff8ee">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background-color:#fffdf9;border:1px solid #eeddcd;border-radius:24px;overflow:hidden;">
          <tr>
            <td align="center" bgcolor="#cf4620" style="padding:28px 24px;border-bottom:6px solid #f2a541;font-family:${SERIF};font-size:28px;line-height:34px;font-weight:bold;color:#ffffff;">
              Easy Kitchen
            </td>
          </tr>
          <tr>
            <td style="padding:36px 32px 0;font-family:${SERIF};font-size:24px;line-height:32px;font-weight:bold;color:#2b1c15;">
              ${title}
            </td>
          </tr>
          <tr>
            <td style="padding:12px 32px 24px;font-family:${SANS};font-size:16px;line-height:26px;color:#6a5449;">
              Hello ${escapeHtml(username)}, ${intro}
            </td>
          </tr>
          <tr>
            <td style="padding:0 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" bgcolor="#ffe9c4" style="padding:22px 12px;border:2px dashed #f2a541;border-radius:18px;font-family:'Courier New', Courier, monospace;font-size:36px;line-height:42px;font-weight:bold;letter-spacing:8px;color:#7d2509;">
                    ${code}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:14px 32px 0;font-family:${SANS};font-size:14px;line-height:22px;color:#6a5449;">
              The code works for <strong style="color:#2b1c15;">15 minutes</strong>. Don’t share it with anyone.
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 32px;font-family:${SANS};font-size:14px;line-height:22px;color:#6a5449;">
              ${ignore}
            </td>
          </tr>
          <tr>
            <td align="center" bgcolor="#fff0dc" style="padding:18px 24px;font-family:${SANS};font-size:13px;line-height:20px;color:#6a5449;">
              Happy cooking, the Easy Kitchen team
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
})

export const resetCodeEmail = (username: string, code: string) => codeEmail(username, code, {
    subject: 'Your Easy Kitchen reset code',
    preview: 'Use this code in the app to choose a new password. It works for 15 minutes.',
    title: 'Let’s get you back in the kitchen',
    intro: 'enter this code in the app to choose a new password:',
    ignore: 'Didn’t request this? You can ignore this email: your password stays the same.'
})

export const confirmEmailMessage = (username: string, code: string) => codeEmail(username, code, {
    subject: 'Confirm your email for Easy Kitchen',
    preview: 'Use this code in the app to confirm your email. It works for 15 minutes.',
    title: 'Welcome to the kitchen',
    intro: 'enter this code in the app to confirm your email:',
    ignore: 'Didn’t request this? You can ignore this email: nothing happens without the code.'
})

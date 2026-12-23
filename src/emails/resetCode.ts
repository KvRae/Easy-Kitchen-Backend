// The password reset email. Colours follow the app (ui/theme/Color.kt).
// Email apps drop <style> blocks, web fonts and remote pictures, so it uses tables, inline styles and system fonts only.

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const SANS = "Poppins, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const SERIF = "Fraunces, Georgia, 'Times New Roman', serif"

export function resetCodeEmail(username: string, code: string): { subject: string, html: string, text: string } {
    return {
        subject: 'Your Easy Kitchen reset code',
        text: `Hello ${username},\n\nYour Easy Kitchen code is ${code}. It works for 15 minutes.\n\n`
            + "Enter it in the app to choose a new password. If you didn't request it, you can ignore this email: "
            + 'your password stays the same.\n\nThe Easy Kitchen team',
        html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Your Easy Kitchen reset code</title>
</head>
<body style="margin:0;padding:0;background-color:#fff8ee;">
  <div style="display:none;max-height:0;overflow:hidden;">Use this code in the app to choose a new password. It works for 15 minutes.</div>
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
              Let’s get you back in the kitchen
            </td>
          </tr>
          <tr>
            <td style="padding:12px 32px 24px;font-family:${SANS};font-size:16px;line-height:26px;color:#6a5449;">
              Hello ${escapeHtml(username)}, enter this code in the app to choose a new password:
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
              Didn’t request this? You can ignore this email: your password stays the same.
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
    }
}

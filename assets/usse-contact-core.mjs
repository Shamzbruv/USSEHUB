// The public pages are written with these details. The server swaps in the ones
// saved on the admin Contact details screen, so keep the two in step.
export const DEFAULT_CONTACT = {call:'18765378173',whatsapp:'18764271661',email:'info@ussehub.com'};
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;

export function contactDigits(value) {
    const text = String(value ?? '').trim();
    const digits = text.replace(/\D/g,'');
    return digits.length === 10 && !text.startsWith('+') ? '1'+digits : digits;
}
export const validNumber = digits => /^[1-9]\d{7,14}$/.test(digits) && (digits[0] !== '1' || digits.length === 11);
export function displayNumber(digits) {
    return /^1\d{10}$/.test(digits) ? `${digits.slice(1,4)}-${digits.slice(4,7)}-${digits.slice(7)}` : '+'+digits;
}
export function validContact(value) {
    return validNumber(value?.call ?? '') && validNumber(value?.whatsapp ?? '') && EMAIL.test(value?.email ?? '');
}

// One pass, so a new number that matches another default is never replaced twice.
export function applyContact(html, contact) {
    const {call,whatsapp,email} = contact;
    const international = displayNumber(call).startsWith('+') ? '+'+call : '+1-'+displayNumber(call);
    const values = {
        '+1-876-537-8173':international,'18765378173':call,'876-537-8173':displayNumber(call),
        '18764271661':whatsapp,'876-427-1661':displayNumber(whatsapp),'info@ussehub.com':email
    };
    return html.replace(/\+1-876-537-8173|18765378173|876-537-8173|18764271661|876-427-1661|info@ussehub\.com/g, found => values[found])
        .replace('</head>', `<script>window.USSE_CONTACT=${JSON.stringify({call,whatsapp,email})};</script></head>`);
}

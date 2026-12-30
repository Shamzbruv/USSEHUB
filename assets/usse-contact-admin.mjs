import {contactDigits,displayNumber,validNumber} from './usse-contact-core.mjs?v=20261230';

// Contact details screen. Permission is enforced by manage_site_contact in the database.
export function mountContactDetails({form,rpc,notice,isAuthorized}) {
    let saved = null;
    const field = name => form.elements[name];
    const button = form.querySelector('[type=submit]');
    const preview = () => {
        for (const name of ['call','whatsapp']) {
            const digits = contactDigits(field(name).value);
            const ok = validNumber(digits);
            field(name).setCustomValidity(ok ? '' : 'Enter the full number, including the area code.');
            form.querySelector(`[data-preview="${name}"]`).textContent = ok ? 'Visitors will see '+displayNumber(digits) : 'Enter the full number, for example 876-555-0100';
        }
    };
    const show = data => {
        saved = data;
        field('call').value = displayNumber(data.call);
        field('whatsapp').value = displayNumber(data.whatsapp);
        field('email').value = data.email;
        form.querySelector('[data-saved]').textContent = 'Last saved '+new Date(data.updated_at).toLocaleString('en-JM',{timeZone:'America/Jamaica',dateStyle:'medium',timeStyle:'short'})+'.';
        button.disabled = false;
        preview();
    };
    async function load() {
        button.disabled = true;
        const data = await rpc('manage_site_contact',{p_action:'list'});
        if (isAuthorized()) show(data);
    }
    form.addEventListener('input',preview);
    form.addEventListener('submit',async event => {
        event.preventDefault();
        if (!isAuthorized() || !saved || button.disabled) return;
        const next = {call:contactDigits(field('call').value),whatsapp:contactDigits(field('whatsapp').value),email:field('email').value.trim().toLowerCase()};
        const changes = [['Calling number',displayNumber(saved.call),displayNumber(next.call)],['WhatsApp',displayNumber(saved.whatsapp),displayNumber(next.whatsapp)],['Email',saved.email,next.email]].filter(([,from,to]) => from !== to);
        if (!changes.length) { notice('Nothing has changed.'); return; }
        if (!confirm('Update these details across the website?\n\n'+changes.map(([label,from,to]) => `${label}: ${from} → ${to}`).join('\n'))) return;
        button.disabled = true;
        try {
            const data = await rpc('manage_site_contact',{p_action:'update',p_payload:{...next,revision:saved.revision}});
            if (!isAuthorized()) return;
            show(data);
            notice('Contact details saved. Visitors will see them within a few seconds.');
        } catch (error) { notice(error.message,true); }
        finally { button.disabled = false; }
    });
    form.querySelector('[data-refresh]').addEventListener('click',() => load().then(() => notice('Contact details refreshed.')).catch(error => notice(error.message,true)));
    return {load,clear() { saved = null; form.reset(); button.disabled = true; form.querySelector('[data-saved]').textContent = ''; }};
}

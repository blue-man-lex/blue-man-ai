const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class BlueManApplication extends HandlebarsApplicationMixin(ApplicationV2) {
    async _prepareContext(options) {
        return { ...(await super._prepareContext(options)), ...(await this.getContextData()) };
    }
}

export function bindApplicationForm(element, save) {
    element.querySelector('form')?.addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const submit = event.submitter;
        if (submit) submit.disabled = true;
        try {
            const FormDataExtended = foundry.applications.ux.FormDataExtended ?? globalThis.FormDataExtended;
            await save(event, new FormDataExtended(form).object);
        } catch (error) {
            console.error('Blue Man AI | Form submission failed', error);
            ui.notifications.error('Blue Man AI: не удалось сохранить изменения.');
        } finally {
            if (submit) submit.disabled = false;
        }
    });
}

export { DialogV2 };

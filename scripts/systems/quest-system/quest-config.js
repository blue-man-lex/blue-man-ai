import { BlueManApplication, bindApplicationForm } from '../ui/applications.js';
import { MOD_ID } from '../../core/settings.js';
import { BlueManFlagHandler } from '../../core/flag-handler.js';

export class BlueManQuestConfig extends BlueManApplication {
    constructor(tokenDoc) {
        super();
        this.tokenDoc = tokenDoc;
    }

    static DEFAULT_OPTIONS = {
        id: 'blue-man-quest-config-{id}',
        classes: ["blue-man-ai-window","blue-man-quest-config"],
        window: { title: "Настройки Сюжета NPC", resizable: false },
        position: { width: 400, height: "auto" }
    };

    static PARTS = {
        body: { template: 'modules/blue-man-ai/templates/quest-config.html' }
    };
    getContextData() {
        const questUuid = this.tokenDoc.getFlag(MOD_ID, 'questJournalUuid')
            || this.tokenDoc.actor?.getFlag(MOD_ID, 'questJournalUuid')
            || (this.tokenDoc.actorId ? game.actors.get(this.tokenDoc.actorId)?.getFlag(MOD_ID, 'questJournalUuid') : null);
        let questName = null;
        
        if (questUuid) {
            const doc = fromUuidSync(questUuid);
            questName = doc?.name || "Неизвестный журнал";
        }

        const mainArcUuid = game.settings.get(MOD_ID, "worldLoreJournal");
        const isQuestActive = this.tokenDoc.getFlag(MOD_ID, 'isQuestActive')
            ?? this.tokenDoc.actor?.getFlag(MOD_ID, 'isQuestActive')
            ?? (this.tokenDoc.actorId ? game.actors.get(this.tokenDoc.actorId)?.getFlag(MOD_ID, 'isQuestActive') : null)
            ?? true;

        return {
            questUuid: questUuid,
            questName: questName,
            isQuestActive: isQuestActive,
            hasMainArc: !!mainArcUuid
        };
    }

    async _onRender(context, options) {
        await super._onRender(context, options);
        const html = $(this.element);
        bindApplicationForm(this.element, this._saveForm.bind(this));
        
        const dropZone = this.element.querySelector('.quest-drop-zone');
        dropZone?.addEventListener('dragover', event => event.preventDefault());
        dropZone?.addEventListener('drop', event => {
            event.preventDefault();
            void this._onDrop(event);
        });

        // Кнопка очистки
        html.find('.clear-quest').click(async (e) => {
            e.preventDefault();
            await BlueManFlagHandler.unset(this.tokenDoc, 'questJournalUuid');
            if (this.tokenDoc.actor) {
                await this.tokenDoc.actor.unsetFlag(MOD_ID, 'questJournalUuid').catch(() => {});
            }
            if (this.tokenDoc.actorId) {
                const baseActor = game.actors.get(this.tokenDoc.actorId);
                if (baseActor && baseActor !== this.tokenDoc.actor) {
                    await baseActor.unsetFlag(MOD_ID, 'questJournalUuid').catch(() => {});
                }
            }
            this.render();
        });
    }

    async _onDrop(event) {
        const data = (foundry.applications.ux.TextEditor ?? globalThis.TextEditor).getDragEventData(event);
        
        if (data.type === "JournalEntry" || data.type === "JournalEntryPage") {
            const uuid = data.uuid;
            // Сохраняем в токен
            await BlueManFlagHandler.set(this.tokenDoc, 'questJournalUuid', uuid);
            await BlueManFlagHandler.set(this.tokenDoc, 'isQuestActive', true); // Авто-включение

            // Сохраняем глобально в Актера (и базового актера, если токен не связан)
            if (this.tokenDoc.actor) {
                await this.tokenDoc.actor.setFlag(MOD_ID, 'questJournalUuid', uuid).catch(() => {});
                await this.tokenDoc.actor.setFlag(MOD_ID, 'isQuestActive', true).catch(() => {});
            }
            if (this.tokenDoc.actorId) {
                const baseActor = game.actors.get(this.tokenDoc.actorId);
                if (baseActor && baseActor !== this.tokenDoc.actor) {
                    await baseActor.setFlag(MOD_ID, 'questJournalUuid', uuid).catch(() => {});
                    await baseActor.setFlag(MOD_ID, 'isQuestActive', true).catch(() => {});
                }
            }

            this.render();
            ui.notifications.info("Журнал квеста привязан к токену и актеру!");
        }
    }

    async _saveForm(event, formData) {
        const isActive = formData.isQuestActive;
        await BlueManFlagHandler.set(this.tokenDoc, 'isQuestActive', isActive);
        if (this.tokenDoc.actor) {
            await this.tokenDoc.actor.setFlag(MOD_ID, 'isQuestActive', isActive).catch(() => {});
        }
        if (this.tokenDoc.actorId) {
            const baseActor = game.actors.get(this.tokenDoc.actorId);
            if (baseActor && baseActor !== this.tokenDoc.actor) {
                await baseActor.setFlag(MOD_ID, 'isQuestActive', isActive).catch(() => {});
            }
        }
    }
}

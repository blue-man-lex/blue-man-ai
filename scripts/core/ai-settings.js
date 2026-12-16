import { credentialsUnlocked, isCredential, saveCredential, unlockCredentials } from './credentials.js';
import { BlueManApplication, bindApplicationForm } from '../systems/ui/applications.js';
import { MOD_ID } from './settings.js';
import { AIProviders } from './ai-providers.js';

export class BlueManAISettings extends BlueManApplication {
    static DEFAULT_OPTIONS = {
        id: 'blue-man-ai-settings-{id}',
        classes: ["blue-man-ai-settings"],
        window: { title: "🤖 Настройки Blue Man AI", resizable: true },
        position: { width: 800, height: 600 }
    };

    static PARTS = {
        body: { template: 'modules/blue-man-ai/templates/ai-settings.html' }
    };
    getContextData() {
        return {
            credentialsUnlocked: credentialsUnlocked(),
            vaultSupported: Boolean(globalThis.crypto?.subtle),
            currentProvider: game.settings.get(MOD_ID, "aiProvider") || "gemini",
            gemini: {
                apiKey: AIProviders.getApiKey('gemini') || "",
                geminiAmbientKey: AIProviders.getCachedSetting("geminiAmbientKey") || "",
                aiModels: AIProviders.getModel('gemini') || ""
            },
            deepseek: {
                apiKey: AIProviders.getApiKey('deepseek') || "",
                aiModels: AIProviders.getModel('deepseek') || ""
            },
            gpt: {
                apiKey: AIProviders.getApiKey('gpt') || "",
                aiModels: AIProviders.getModel('gpt') || ""
            },
            yandex: {
                iamToken: AIProviders.getApiKey('yandex') || "",
                folderId: AIProviders.getCachedSetting("yandexFolderId") || "",
                aiModels: AIProviders.getModel('yandex') || ""
            },
            ollama: {
                url: AIProviders.getCachedSetting("ollamaUrl") || "http://localhost:11434",
                aiModels: AIProviders.getModel('ollama') || ""
            },
            custom: {
                url: AIProviders.getCachedSetting("customUrl") || "",
                apiKey: AIProviders.getApiKey('custom') || "",
                aiModels: AIProviders.getModel('custom') || "",
                customFormat: AIProviders.getCachedSetting("customFormat") || "openai",
                customParams: AIProviders.getCachedSetting("customParams") || '{"temperature": 0.7, "max_tokens": 1000}'
            }
        };
    }

    async _onRender(context, options) {
        await super._onRender(context, options);
        const html = $(this.element);
        bindApplicationForm(this.element, this._saveForm.bind(this));
        
        const tab = this.activeProviderTab ?? context.currentProvider;
        const changeTab = selected => {
            this.activeProviderTab = selected;
            html.find('.tabs-nav [data-tab], .content .tab').each((_, part) => {
                part.classList.toggle('active', part.dataset.tab === selected);
            });
        };
        changeTab(tab);
        html.find('.tabs-nav [data-tab]').on('click', event => changeTab(event.currentTarget.dataset.tab));

        const unlock = html.find('[data-unlock-vault]');
        const password = html.find('[data-vault-password]');
        password.on('keydown', event => {
            if (event.key !== 'Enter' || event.originalEvent?.isComposing) return;
            event.preventDefault();
            unlock.trigger('click');
        });
        unlock.on('click', async event => {
            const button = event.currentTarget;
            if (button.disabled) return;
            const field = password[0];
            const feedback = this.element.querySelector('[data-vault-feedback]');
            feedback.textContent = '';
            button.disabled = true;
            try {
                await unlockCredentials(field.value);
                field.value = '';
                await this.render();
            } catch (error) {
                feedback.textContent = error.message || 'Не удалось открыть хранилище ключей.';
            } finally {
                button.disabled = false;
            }
        });
        html.find('.set-provider, .test-connection').on('click', async event => {
            const button = event.currentTarget;
            const provider = button.dataset.provider;
            if (button.disabled) return;
            button.disabled = true;
            try {
                await this._saveValues(new FormData(button.form));
                if (button.classList.contains('set-provider')) {
                    await game.settings.set(MOD_ID, 'aiProvider', provider);
                    ui.notifications.info(`Активный провайдер: ${provider.toUpperCase()}`);
                    await this.render();
                } else await this._testConnection(provider);
            } catch (error) {
                ui.notifications.error(error.message || 'Не удалось сохранить настройки.');
            } finally {
                button.disabled = false;
            }
        });
    }

    async _testConnection(provider) {
        // 🛡️ Защита от спама - проверяем上次 тест
        const now = Date.now();
        const lastTest = this._lastTestTime || 0;
        if (now - lastTest < 5000) { // 5 секунд между тестами
            ui.notifications.warn("⏰ Подожди 5 секунд перед следующим тестом");
            return;
        }
        this._lastTestTime = now;
        
        ui.notifications.info(`Проверка соединения с ${provider}...`);
        
        try {
            // Делаем реальный тестовый вызов API
            const testResponse = await AIProviders.callProvider(provider, 
                "Тестовый запрос. Ответь одним словом: OK", 
                { name: "Тестовый NPC" }, 
                {}, 
                []
            );
            
            if (/^OK[.!]?$/i.test(testResponse?.trim() ?? "")) {
                ui.notifications.info(`✅ Соединение с ${provider} успешно проверено!`);
            } else {
                ui.notifications.warn("Провайдер не подтвердил соединение. Проверьте ключ, адрес и модель.");
            }
        } catch (error) {
            ui.notifications.error(`❌ Ошибка соединения с ${provider}: ${error.message}`);
        }
    }

    async _saveForm(_event, formData) {
        try {
            await this._saveValues(Object.entries(formData));
            ui.notifications.info('Настройки Blue Man AI сохранены.');
        } catch (error) {
            ui.notifications.error(error.message || 'Не удалось сохранить настройки.');
        }
    }

    async _saveValues(entries) {
        const values = [...entries].filter(([key]) =>
            isCredential(key) || game.settings.settings.has(`${MOD_ID}.${key}`)
        );
        const custom = values.find(([key]) => key === 'customParams')?.[1];
        if (custom !== undefined) AIProviders.parseCustomParams(custom);
        for (const [key, value] of values) {
            if (isCredential(key)) {
                if (credentialsUnlocked() && AIProviders.getCachedSetting(key) !== value) await saveCredential(key, value);
            } else if (game.settings.get(MOD_ID, key) !== value) {
                await game.settings.set(MOD_ID, key, value);
            }
        }
        AIProviders.clearCache();
    }
}
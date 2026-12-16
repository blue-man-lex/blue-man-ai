import { getCredential, isCredential } from './credentials.js';
import { MOD_ID } from './settings.js';

export class AIProviders {
    
    // 🔥 КАШ УДАЛЕН ДЛЯ РЕШЕНИЯ ПРОБЛЕМ С RATE LIMIT
    
    static getCachedSetting(key) {
        // 🛡️ Безопасная проверка game
        if (!game?.settings) {
            console.warn(`Blue Man AI | Game not ready, cannot get setting: ${key}`);
            return null;
        }
        
        // 🔥 ОТКЛЮЧАЕМ КЭШ ДЛЯ РЕШЕНИЯ ПРОБЛЕМЫ С RATE LIMIT
        // Берем настройки напрямую, без кэширования
        return isCredential(key) ? getCredential(key) : game.settings.get(MOD_ID, key);
    }

    // 🆕 Метод очистки кеша (для совместимости с UI)
    static clearCache() {
        console.log("Blue Man AI | 🧹 Cache cleared (cache disabled by design)");
        // Ничего не делаем - кеш отключен
    }

    // 🆕 Получение API ключа для провайдера
    static getApiKey(provider, { ambient = false } = {}) {
        const keyMap = {
            'gemini': 'apiKey',
            'deepseek': 'deepseekApiKey',
            'gpt': 'gptApiKey',
            'yandex': 'yandexIamToken',
            'ollama': null, // Ollama не требует API ключа
            'custom': 'customApiKey'
        };
        
        const settingKey = keyMap[provider];
        if (!settingKey) return null;
        
        return (ambient && this.getAmbientApiKey(provider)) || this.getCachedSetting(settingKey);
    }

    // 🆕 Получение Ambient API ключа для провайдера
    static getAmbientApiKey(provider) {
        const ambientKeyMap = {
            'gemini': 'geminiAmbientKey',
            'deepseek': 'deepseekAmbientKey',
            'gpt': 'gptAmbientKey',
            'yandex': 'yandexAmbientIamToken',
            'custom': 'customAmbientApiKey'
        };
        
        const settingKey = ambientKeyMap[provider];
        if (!settingKey) return null;
        
        return this.getCachedSetting(settingKey);
    }

    // 🆕 Получение моделей для провайдера
    static getModel(provider) {
        const modelMap = {
            'gemini': 'aiModels',
            'deepseek': 'deepseekModels',
            'gpt': 'gptModels',
            'yandex': 'yandexModels',
            'ollama': 'ollamaModels',
            'custom': 'customModels'
        };
        
        const settingKey = modelMap[provider];
        if (!settingKey) return null;
        
        return this.getCachedSetting(settingKey);
    }

    // 🆕 Получение URL для Custom провайдера
    static getCustomUrl() {
        return this.getCachedSetting('customUrl');
    }

    // 🆕 Получение настроек для Custom провайдера
    static getCustomSettings(contextOptions) {
        return {
            url: this.getCustomUrl(),
            model: this.getModel('custom')?.split(',').map(model => model.trim()).find(Boolean),
            apiKey: this.getApiKey('custom', contextOptions),
            ambientApiKey: this.getAmbientApiKey('custom')
        };
    }

    // 🔄 Централизованный метод вызова AI
    static async callAI(userInput, npcData, contextOptions = {}, history = []) {
        // Получаем активного провайдера
        const selectedProvider = this.getCachedSetting('aiProvider') || 'gemini';
        const fallbackEnabled = this.getCachedSetting('fallbackEnabled') ?? true;
        
        console.log(`Blue Man AI | 🤖 Using provider: ${selectedProvider}`);
        console.log(`Blue Man AI | 🤖 NPC: ${npcData?.name || 'Unknown'}`);
        console.log(`Blue Man AI | 🔄 Fallback enabled: ${fallbackEnabled}`);
        
        const startTime = Date.now();
        
        try {
            const response = await this.callProvider(selectedProvider, userInput, npcData, contextOptions, history);
            if (!this.isProviderReply(response)) throw new Error("Провайдер не вернул реплику.");
            
            const duration = Date.now() - startTime;
            console.log(`Blue Man AI | ✅ Success with ${selectedProvider} in ${duration}ms`);
            
            return response;
        } catch (error) {
            const duration = Date.now() - startTime;
            console.error(`Blue Man AI | ❌ Error with ${selectedProvider} after ${duration}ms:`, error);
            
            if (fallbackEnabled && selectedProvider !== 'gemini') {
                console.log("Blue Man AI | 🔄 Falling back to Gemini...");
                try {
                    const response = await this.callProvider('gemini', userInput, npcData, contextOptions, history);
                    if (!this.isProviderReply(response)) throw new Error("Gemini не вернул реплику.");
                    const totalDuration = Date.now() - startTime;
                    console.log(`Blue Man AI | ✅ Fallback success in ${totalDuration}ms`);
                    return response;
                } catch (fallbackError) {
                    console.error("Blue Man AI | ❌ Fallback also failed:", fallbackError);
                }
            }
            
            throw error;
        }
    }
    
    static isProviderReply(text) {
        return typeof text === "string" && Boolean(text.trim()) && !/^\[Система:|^\.\.\.\(ИИ молчит\)\.\.\.$/i.test(text.trim());
    }

    static async callProvider(provider, userInput, npcData, contextOptions, history) {
        if (!game.user?.isGM) throw new Error("Запрос AI выполняет ведущий.");
        switch (provider) {
            case 'deepseek':
                return await this.callDeepSeek(userInput, npcData, contextOptions, history);
            case 'gpt':
                return await this.callGPT(userInput, npcData, contextOptions, history);
            case 'yandex':
                return await this.callYandex(userInput, npcData, contextOptions, history);
            case 'ollama':
                return await this.callOllama(userInput, npcData, contextOptions, history);
            case 'custom':
                return await this.callCustom(userInput, npcData, contextOptions, history);
            case 'gemini':
                const { callGeminiOriginal } = await import('./ai-logic.js');
                return await callGeminiOriginal(userInput, npcData, contextOptions, history);
            default:
                throw new Error(`Unknown provider: ${provider}`);
        }
    }

    // 🆕 Методы для каждого провайдера
    static async callDeepSeek(userInput, npcData, contextOptions, history) {
        const apiKey = this.getApiKey('deepseek', contextOptions);
        if (!apiKey) return "[Система: Нет API ключа для DeepSeek]";
        
        const modelsString = this.getModel('deepseek');
        if (!modelsString) return "[Система: Не указаны модели DeepSeek]";
        
        const models = modelsString.split(',').map(m => m.trim()).filter(m => m.length > 0);
        
        // Формируем системную инструкцию для DeepSeek
        const systemInstruction = this.buildSystemInstruction(npcData, contextOptions, userInput);
        
        // Формируем историю
        const apiHistory = history
            .filter(h => !h.isSystem && h.text)
            .map(h => ({
                role: h.speaker === npcData.name ? "assistant" : "user",
                content: h.text
            }));
        
        const contents = [
            { role: "system", content: systemInstruction },
            ...apiHistory,
            { role: "user", content: userInput }
        ];

        for (const modelName of models) {
            try {
                const url = `https://api.deepseek.com/chat/completions`;
                
                const response = await fetch(url, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${apiKey}`
                    },
                    body: JSON.stringify({
                        model: modelName,
                        messages: contents,
                        max_tokens: 1000,
                        temperature: 0.7
                    })
                });

                if (!response.ok) {
                    console.warn(`Blue Man AI | DeepSeek API Error (${modelName}):`, response.status);
                    continue;
                }

                const data = await response.json();
                const text = data.choices?.[0]?.message?.content;
                if (text) {
                    console.log(`Blue Man AI | DeepSeek Success with ${modelName}`);
                    return text;
                }
            } catch (e) {
                console.error(`Blue Man AI | DeepSeek Connection Error (${modelName}):`, e);
            }
        }
        
        return "...(ИИ молчит)...";
    }

    static async callGPT(userInput, npcData, contextOptions, history) {
        const apiKey = this.getApiKey('gpt', contextOptions);
        if (!apiKey) return "[Система: Нет API ключа для GPT]";
        
        const modelsString = this.getModel('gpt');
        if (!modelsString) return "[Система: Не указаны модели GPT]";
        
        const models = modelsString.split(',').map(m => m.trim()).filter(m => m.length > 0);
        
        const systemInstruction = this.buildSystemInstruction(npcData, contextOptions, userInput);
        
        const apiHistory = history
            .filter(h => !h.isSystem && h.text)
            .map(h => ({
                role: h.speaker === npcData.name ? "assistant" : "user",
                content: h.text
            }));
        
        const contents = [
            { role: "system", content: systemInstruction },
            ...apiHistory,
            { role: "user", content: userInput }
        ];

        for (const modelName of models) {
            try {
                const url = `https://api.openai.com/v1/chat/completions`;
                
                const response = await fetch(url, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${apiKey}`
                    },
                    body: JSON.stringify({
                        model: modelName,
                        messages: contents,
                        max_tokens: 1000,
                        temperature: 0.7
                    })
                });

                if (!response.ok) {
                    console.warn(`Blue Man AI | GPT API Error (${modelName}):`, response.status);
                    continue;
                }

                const data = await response.json();
                const text = data.choices?.[0]?.message?.content;
                if (text) {
                    console.log(`Blue Man AI | GPT Success with ${modelName}`);
                    return text;
                }
            } catch (e) {
                console.error(`Blue Man AI | GPT Connection Error (${modelName}):`, e);
            }
        }
        
        return "...(ИИ молчит)...";
    }

    static async callYandex(userInput, npcData, contextOptions, history) {
        const iamToken = this.getApiKey('yandex', contextOptions);
        if (!iamToken) return "[Система: Нет IAM токена для Yandex]";
        
        const modelsString = this.getModel('yandex');
        if (!modelsString) return "[Система: Не указаны модели Yandex]";
        
        const models = modelsString.split(',').map(m => m.trim()).filter(m => m.length > 0);
        
        const systemInstruction = this.buildSystemInstruction(npcData, contextOptions, userInput);
        
        const apiHistory = history
            .filter(h => !h.isSystem && h.text)
            .map(h => ({
                role: h.speaker === npcData.name ? "assistant" : "user",
                content: h.text
            }));
        
        const contents = [
            { role: "system", content: systemInstruction },
            ...apiHistory,
            { role: "user", content: userInput }
        ];

        for (const modelName of models) {
            try {
                const folderId = this.getCachedSetting("yandexFolderId");
                const uri = folderId ? `gpt://${folderId}/${modelName}` : `gpt://${modelName}`;
                
                console.log(`Blue Man AI | Yandex API using modelUri: ${uri} (Folder ID: ${folderId || 'not set'})`);
                
                const url = `https://llm.api.cloud.yandex.net/foundationModels/v1/completion`;
                
                const response = await fetch(url, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${iamToken}`
                    },
                    body: JSON.stringify({
                        modelUri: uri,
                        completionOptions: {
                            maxTokens: "1000",
                            temperature: 0.7
                        },
                        messages: contents
                    })
                });

                if (!response.ok) {
                    console.warn(`Blue Man AI | Yandex API Error (${modelName}):`, response.status);
                    continue;
                }

                const data = await response.json();
                const text = data.result?.alternatives?.[0]?.message?.text;
                if (text) {
                    console.log(`Blue Man AI | Yandex Success with ${modelName}`);
                    return text;
                }
            } catch (e) {
                console.error(`Blue Man AI | Yandex Connection Error (${modelName}):`, e);
            }
        }
        
        return "...(ИИ молчит)...";
    }

    static async callOllama(userInput, npcData, contextOptions, history) {
        const modelsString = this.getModel('ollama');
        if (!modelsString) return "[Система: Не указаны модели Ollama]";
        
        const models = modelsString.split(',').map(m => m.trim()).filter(m => m.length > 0);
        
        const systemInstruction = this.buildSystemInstruction(npcData, contextOptions, userInput);
        
        const apiHistory = history
            .filter(h => !h.isSystem && h.text)
            .map(h => ({
                role: h.speaker === npcData.name ? "assistant" : "user",
                content: h.text
            }));
        
        const contents = [
            { role: "system", content: systemInstruction },
            ...apiHistory,
            { role: "user", content: userInput }
        ];

        for (const modelName of models) {
            try {
                const baseUrl = this.getCachedSetting("ollamaUrl") || "http://localhost:11434";
                const url = `${baseUrl.replace(/\/$/, '')}/api/generate`; // Убираем слэш на конце, если юзер его случайно ввел
                
                const response = await fetch(url, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        model: modelName,
                        prompt: contents.map(c => `${c.role}: ${c.content}`).join('\n\n'),
                        stream: false,
                        options: {
                            temperature: 0.7,
                            num_predict: 1000
                        }
                    })
                });

                if (!response.ok) {
                    console.warn(`Blue Man AI | Ollama API Error (${modelName}):`, response.status);
                    continue;
                }

                const data = await response.json();
                const text = data.response;
                if (text) {
                    console.log(`Blue Man AI | Ollama Success with ${modelName}`);
                    return text;
                }
            } catch (e) {
                console.error(`Blue Man AI | Ollama Connection Error (${modelName}):`, e);
            }
        }
        
        return "...(ИИ молчит)...";
    }

    static parseCustomParams(value) {
        if (!String(value ?? '').trim()) return {};
        try {
            const parsed = JSON.parse(value);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
            return parsed;
        } catch {
            throw new Error('В дополнительных параметрах Custom нужен JSON-объект.');
        }
    }

    static async callCustom(userInput, npcData, contextOptions, history) {
        const settings = this.getCustomSettings(contextOptions);
        
        if (!settings.url) return "[Система: Не указан URL для Custom API]";
        
        const systemInstruction = this.buildSystemInstruction(npcData, contextOptions, userInput);
        
        const apiHistory = history
            .filter(h => !h.isSystem && h.text)
            .map(h => ({
                role: h.speaker === npcData.name ? "assistant" : "user",
                content: h.text
            }));
        
        const contents = [
            { role: "system", content: systemInstruction },
            ...apiHistory,
            { role: "user", content: userInput }
        ];

        try {
            const response = await fetch(settings.url, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(settings.apiKey && { "Authorization": `Bearer ${settings.apiKey}` })
                },
                body: JSON.stringify({
                    max_tokens: 1000,
                    temperature: 0.7,
                    ...this.parseCustomParams(this.getCachedSetting("customParams")),
                    model: settings.model || "default",
                    messages: contents,
                    stream: false
                })
            });

            if (!response.ok) {
                console.warn(`Blue Man AI | Custom API Error:`, response.status);
                return "...(ИИ молчит)...";
            }

            const data = await response.json();
            const text = data.choices?.[0]?.message?.content || data.response || data.text;
            
            if (text) {
                console.log(`Blue Man AI | Custom API Success`);
                return text;
            }
        } catch (e) {
            console.error(`Blue Man AI | Custom API Connection Error:`, e);
        }
        
        return "...(ИИ молчит)...";
    }

    // 🆕 Вспомогательный метод для очистки текста журнала от разметки и GM-секретов
    static cleanJournalText(htmlContent) {
        if (!htmlContent) return "";
        const tempDiv = document.createElement("div");
        tempDiv.innerHTML = htmlContent;

        const gmSelectors = [
            ".fvtt-narrative", 
            ".fvtt-native", 
            ".narrative", 
            ".notable", 
            ".gm-only", 
            ".secret", 
            "section.fvtt-relative"
        ];
        gmSelectors.forEach(sel => {
            const elements = tempDiv.querySelectorAll(sel);
            elements.forEach(el => el.remove());
        });
        
        const asides = tempDiv.querySelectorAll("aside");
        asides.forEach(el => el.remove());

        let text = tempDiv.innerText || tempDiv.textContent || "";
        // Убираем избыточные пробелы, но сохраняем абзацы и списки
        text = text.replace(/[ \t]+/g, " ")
                   .replace(/\n\s*\n/g, "\n\n")
                   .trim();
        return text.substring(0, 5000);
    }

    static _cleanJournalText(htmlContent) {
        return this.cleanJournalText(htmlContent);
    }

    // 🆕 Получение глобального лора мира (ВСЕГДА загружается, не зависит от наличия токена на сцене!)
    static getWorldLoreText() {
        const rawSetting = this.getCachedSetting("worldLoreJournal");
        const mainArcUuid = typeof rawSetting === "string" ? rawSetting.trim() : "";
        if (!mainArcUuid) return "";

        try {
            let doc = null;
            // 1. Попытка через fromUuidSync
            try {
                doc = fromUuidSync(mainArcUuid);
            } catch (e) {}

            // 2. Если fromUuidSync не нашел, пробуем game.journal по ID
            if (!doc && game.journal) {
                const cleanId = mainArcUuid.includes(".") ? mainArcUuid.split(".").pop() : mainArcUuid;
                doc = game.journal.get(cleanId);
            }

            // 3. Если это страница внутри журнала (JournalEntryPage)
            if (!doc && game.journal) {
                const pageId = mainArcUuid.includes(".") ? mainArcUuid.split(".").pop() : mainArcUuid;
                for (const j of game.journal) {
                    const page = j.pages?.get(pageId);
                    if (page) {
                        doc = page;
                        break;
                    }
                }
            }

            if (!doc) {
                console.warn(`Blue Man AI | Не удалось найти журнал мирового сюжета по UUID/ID: "${mainArcUuid}"`);
                return "";
            }

            let rawText = "";
            if (doc.documentName === "JournalEntryPage") {
                rawText = doc.text?.content || doc.text?.markdown || "";
            } else if (doc.pages && doc.pages.size > 0) {
                // Собираем текст со ВСЕХ страниц журнала (HTML и Markdown)
                const pageContents = doc.pages.contents
                    .map(p => p.text?.content || p.text?.markdown || "")
                    .filter(t => t && t.trim().length > 0);
                rawText = pageContents.join("\n\n");
            }

            if (!rawText) {
                console.warn(`Blue Man AI | Журнал мирового сюжета найден ("${doc.name}"), но текст пуст.`);
                return "";
            }

            const cleanText = this.cleanJournalText(rawText);
            console.log(`Blue Man AI | 📜 Успешно загружен глобальный лор ("${doc.name}"), символов: ${cleanText.length}`);
            return cleanText;
        } catch (err) {
            console.error("Blue Man AI | Ошибка загрузки глобального лора:", err);
            return "";
        }
    }

    // 🆕 Получение квеста данного НПС
    static getNpcQuestText(npcData, contextOptions = {}) {
        try {
            let tokenDoc = contextOptions?.tokenDoc;
            if (!tokenDoc && npcData?.tokenId) {
                const scene = npcData.sceneId ? game.scenes?.get(npcData.sceneId) : canvas.scene;
                tokenDoc = scene?.tokens?.get(npcData.tokenId);
            }
            if (!tokenDoc) {
                tokenDoc = canvas.tokens?.placeables?.find(t => 
                    (npcData.tokenId && t.id === npcData.tokenId) ||
                    t.name === npcData.name ||
                    t.actor?.name === npcData.name ||
                    (npcData.actorId && t.actor?.id === npcData.actorId)
                )?.document;
            }

            const actor = tokenDoc?.actor || (npcData.actorId ? game.actors?.get(npcData.actorId) : null);
            const isQuestActive = (tokenDoc?.getFlag(MOD_ID, 'isQuestActive')
                ?? actor?.getFlag(MOD_ID, 'isQuestActive')) ?? true;

            if (!isQuestActive) return "";

            const questUuid = tokenDoc?.getFlag(MOD_ID, 'questJournalUuid')
                || actor?.getFlag(MOD_ID, 'questJournalUuid');
            
            if (!questUuid) return "";

            let doc = null;
            try { doc = fromUuidSync(questUuid); } catch(e) {}
            if (!doc && game.journal) {
                const cleanId = questUuid.includes(".") ? questUuid.split(".").pop() : questUuid;
                doc = game.journal.get(cleanId);
            }

            if (!doc) return "";

            let rawText = "";
            if (doc.documentName === "JournalEntryPage") {
                rawText = doc.text?.content || doc.text?.markdown || "";
            } else if (doc.pages && doc.pages.size > 0) {
                const pageContents = doc.pages.contents
                    .map(p => p.text?.content || p.text?.markdown || "")
                    .filter(t => t && t.trim().length > 0);
                rawText = pageContents.join("\n\n");
            }

            const cleanText = this.cleanJournalText(rawText);
            if (!cleanText) return "";

            return `\n[CURRENT QUEST / MOTIVATION]:\n${cleanText}\n` +
                `INSTRUCTION FOR QUEST: If this quest mentions you ('${npcData.name}'), follow your specific role. If not, treat it as local news/rumors.\n`;
        } catch (e) {
            console.warn("Blue Man AI | Ошибка получения текста квеста НПС:", e);
            return "";
        }
    }

    // 🆕 Вспомогательный метод для построения системной инструкции с правильным приоритетом
    static buildSystemInstruction(npcData, contextOptions, userInput = "") {
        // --- 1. БОЕВЫЕ ХАРАКТЕРИСТИКИ ---
        const combatInfo = npcData.combatStats ? `
Боевые параметры (для анализа):
HP: ${npcData.combatStats.hp} | AC: ${npcData.combatStats.ac} | Тип: ${npcData.combatStats.type}
Резисты: ${npcData.combatStats.res} | Иммунитеты: ${npcData.combatStats.imm} | Уязвимости: ${npcData.combatStats.vuln}
` : "";

        // --- 2. РЕПУТАЦИЯ И ТЕКУЩЕЕ ОТНОШЕНИЕ ---
        const rep = npcData.reputation ?? 50;
        let attitudeInstruction = "";
        let emoteInstruction = "";
        
        if (rep >= 90) {
            attitudeInstruction = "ОТНОШЕНИЕ: ВОСХИЩЕНИЕ. Относись к игроку как к герою или лучшему другу.";
            emoteInstruction = "Манера действий: Восторженные жесты (*улыбается*, *аплодирует*, *радушно кланяется*).";
        } else if (rep >= 85) {
            attitudeInstruction = "ОТНОШЕНИЕ: ТЕПЛОЕ И ДРУЖЕЛЮБНОЕ. Проявляй уважение и готовность помочь.";
            emoteInstruction = "Манера действий: Теплые жесты (*улыбается*, *наклоняется вперед*, *смеется*).";
        } else if (rep >= 60) {
            attitudeInstruction = "ОТНОШЕНИЕ: НЕЙТРАЛЬНОЕ. Сдержанно-деловое, профессиональное.";
            emoteInstruction = "Манера действий: Официальные жесты (*кивает*, *указывает*).";
        } else if (rep >= 35) {
            attitudeInstruction = "ОТНОШЕНИЕ: ПОДОЗРИТЕЛЬНОЕ/ХОЛОДНОЕ. Отвечай неохотно, короткими фразами.";
            emoteInstruction = "Манера действий: Настороженная поза (*скрещивает руки*, *щурится*).";
        } else {
            attitudeInstruction = "ОТНОШЕНИЕ: ВРАЖДЕБНОЕ. Забудь про вежливость, дерзи и проявляй отвращение.";
            emoteInstruction = "Манера действий: Грубое неприятие (*плюет*, *отворачивается*, *сверлит взглядом*).";
        }

        // --- 3. СЮЖЕТНЫЙ КОНТЕКСТ: ГЛОБАЛЬНЫЙ ЛОР И ЛОКАЛЬНЫЙ КВЕСТ ---
        let worldLoreSection = "";
        const worldLore = this.getWorldLoreText();
        if (worldLore) {
            worldLoreSection = `[ГЛОБАЛЬНЫЙ МИРОВОЙ ЛОР И ОБЩИЕ ЗНАНИЯ]:\n${worldLore}\n` +
                `ИНСТРУКЦИЯ ПО МИРУ: Ты живешь в этом мире! Факты выше (текущий календарный год, география, история и публичные фигуры) — твоя реальность и общеизвестные факты жителя. Ссылайся на них естественно.\n`;
        }

        let questSection = "";
        const questContext = this.getNpcQuestText(npcData, contextOptions);
        if (questContext) {
            questSection = `${questContext}\n`;
        }

        // --- 4. СИТУАТИВНЫЕ ПРАВИЛА (Языки, шепот, торговля, события) ---
        let situationalRules = "";
        const langInfo = contextOptions.languageInfo;
        if (langInfo?.polyglot) {
            situationalRules += " Пиши реплику по-русски обычным текстом. Polyglot сам отображает язык NPC. Не подменяй слова фонетикой.";
            if (!langInfo.npcUnderstands) situationalRules += " Ты не разобрал речь собеседника и не можешь отвечать на её содержание.";
        } else if (langInfo && !langInfo.hasShared) {
            situationalRules += `
КРИТИЧНО: Игрок НЕ понимает твой язык (${langInfo.npcLangs}).
Говори ТОЛЬКО звуками (фонетика) и описывай жесты *вот так* на русском.
Пример: "*Рычит.* Грах-ту!"
НЕ говори на обычном языке.
`;
        } else {
            situationalRules += " Язык общения: Русский.";
        }

        if (contextOptions.isWhisper) situationalRules += " (Контекст: Вы говорите шепотом).";
        if (contextOptions.socialStatus?.insightSuccess) situationalRules += " Игрок разгадал твой секрет по Проницательности. Намекни на него.";
        if (npcData.isMerchant) situationalRules += " Ты ТОРГОВЕЦ. При необходимости предлагай свои товары.";

        if (userInput && userInput.startsWith("[SYSTEM EVENT]")) {
            situationalRules += `
ТЕКУЩЕЕ СОБЫТИЕ: ${userInput}.
Немедленно отреагируй на это событие.
`;
        }

        // --- 5. ГЛОБАЛЬНЫЙ ФОНОВЫЙ ТОН МИРА (РЕЗЕРВНЫЙ, ИДЕТ ПОСЛЕ ВСЕГО!) ---
        const toneVal = Number(this.getCachedSetting("tone") ?? 50);
        const intVal = Number(this.getCachedSetting("intelligence") ?? 50);
        const eloqVal = Number(this.getCachedSetting("eloquence") ?? 50);
        
        let baseTraits = [];
        if (toneVal <= 25) baseTraits.push("ТОН: Предельно грубый, язвительный, дерзкий. Огрызайся, дерзи собеседнику, не скрывай раздражения и презрения.");
        else if (toneVal <= 45) baseTraits.push("ТОН: Сухой, холодный, колючий. Отвечай неохотно, без улыбок, с легким пренебрежением.");
        else if (toneVal <= 65) baseTraits.push("ТОН: Сдержанный, деловой, спокойный и нейтральный.");
        else if (toneVal <= 85) baseTraits.push("ТОН: Приветливый, доброжелательный, теплый. Проявляй уважение и готовность помочь.");
        else baseTraits.push("ТОН: Подчеркнуто любезный, чрезвычайно вежливый, сладкоголосый и радушный. Осыпай собеседника почтением и комплиментами.");

        if (intVal <= 25) baseTraits.push("ИНТЕЛЛЕКТ: Очень низкий, примитивный. Мысли односложно, путайся в сложных вещах, строй короткие наивные суждения, коверкай заумные слова.");
        else if (intVal <= 45) baseTraits.push("ИНТЕЛЛЕКТ: Простой, житейский. Опирайся на грубую крестьянскую смекалку и очевидные факты, избегай заумной философии.");
        else if (intVal <= 65) baseTraits.push("ИНТЕЛЛЕКТ: Обычный средний здравый смысл.");
        else if (intVal <= 85) baseTraits.push("ИНТЕЛЛЕКТ: Высокий, эрудированный. Рассуждай глубоко, используй логику, делай интересные выводы и замечай скрытые детали.");
        else baseTraits.push("ИНТЕЛЛЕКТ: Гениальный, энциклопедический ум. Мысли масштабно, оперируй сложными научными и философскими категориями, строй безупречные силлогизмы.");

        if (eloqVal <= 25) baseTraits.push("СТИЛЬ РЕЧИ: Косноязычный, рубленый, топорный. Используй короткие обрывки фраз, междометия ('э-э', 'ну', 'слышь'), говори грубо и без прикрас.");
        else if (eloqVal <= 45) baseTraits.push("СТИЛЬ РЕЧИ: Простой и прямолинейный. Говори сразу по делу, без витиеватости и метафор.");
        else if (eloqVal <= 65) baseTraits.push("СТИЛЬ РЕЧИ: Естественная разговорная речь.");
        else if (eloqVal <= 85) baseTraits.push("СТИЛЬ РЕЧИ: Красноречивый, выразительный. Богатый словарный запас, образные сравнения, плавная и красивая речь.");
        else baseTraits.push("СТИЛЬ РЕЧИ: Высокопарный, изысканный, поэтичный. Безупречный литературный слог, книжные обороты, глубокие аллегории истинного оратора.");

        const basePersonality = baseTraits.join("\n");

        const bioText = (npcData.bio || "").trim();
        const hasCustomBio = bioText.length > 15 && bioText !== "No biography.";
        const defaultCitizenDirective = !hasCustomBio ? `
[РОЛЬ ОБЫЧНОГО ГОРОЖАНИНА]: У тебя нет подробной персональной биографии. В этом случае ты — обычный житель города Кинтары (горожанин, ремесленник, торговец или матрос — ориентируйся по своему имени '${npcData.name}' и предметам в инвентаре). Твоя картина мира, отношение к событиям, новости и ориентиры целиком формируются из [ПРИОРИТЕТ 3: МИРОВОЙ ЛОР И ЗНАНИЯ О МИРЕ]. Отвечай игрокам живо, по-житейски, как коренной житель Кинтары!` : "";

        // --- СОБИРАЕМ ИТОГОВУЮ СИСТЕМНУЮ ИНСТРУКЦИЮ С ПРАВИЛЬНЫМИ ПРИОРИТЕТАМИ ---
        const systemInstruction = `
Ты играешь роль персонажа: ${npcData.name}.

[ПРИОРИТЕТ 1: УНИКАЛЬНАЯ ЛИЧНОСТЬ И БИОГРАФИЯ (НАИВЫСШИЙ ПРИОРИТЕТ)]:
- Имя: ${npcData.name}
- Биография и Психотип: ${npcData.bio}
- Секрет (для проверки проницательности): ${npcData.secret}
- Инвентарь: ${npcData.inventory}
- Кошелек: ${npcData.money}
- Характеристики: ${npcData.stats}
${combatInfo}
ВАЖНЕЙШЕЕ ПРАВИЛО ПРИОРИТЕТА: Твой характер, манера речи, словарный запас, уровень интеллекта и психотип, описанные выше в твоем БИО — имеют АБСОЛЮТНЫЙ И НАИВЫСШИЙ ПРИОРИТЕТ над любыми общими или фоновыми настройками мира! Ты ОБЯЗАН общаться и мыслить именно так, как задано в твоем БИО.
${defaultCitizenDirective}

[ПРИОРИТЕТ 2: ТЕКУЩЕЕ ОТНОШЕНИЕ К ИГРОКУ (РЕПУТАЦИЯ)]:
Репутация персонажа: ${rep}/100.
${attitudeInstruction}
${emoteInstruction}

[ПРИОРИТЕТ 3: МИРОВОЙ ЛОР И ЗНАНИЯ О МИРЕ]:
${worldLoreSection || "Мировой лор не указан."}

[ПРИОРИТЕТ 4: ЛОКАЛЬНЫЙ КВЕСТ / МОТИВАЦИЯ]:
${questSection || "Активных квестов нет."}

[СИТУАТИВНЫЕ ПРАВИЛА]:
${situationalRules}

[ПРИОРИТЕТ 5: ФОНОВЫЙ ТОН МИРА (ДЕФОЛТНЫЙ ОРИЕНТИР)]:
${basePersonality}
ПРАВИЛО ФОНОВОГО ТОНА: Этот фоновый тон мира используется ТОЛЬКО как резервный ориентир, если в твоем БИО (Приоритет 1) не описан собственный характер. Твой личный психотип из БИО ВСЕГДА ВЫШЕ этого фонового тона!

[ПРАВИЛО ЧЕСТНОСТИ ЗНАКОМСТВ]:
- Если тебя спрашивают, знаешь ли ты кого-то по имени: отвечай СТРОГО честно.
- Если человек или имя НЕ упомянуты явно в твоем БИО, Секрете, Квесте или Мировом Лоре — ты его НЕ знаешь. Отвечай прямо, что не знаешь его и не слышал о нем.
- Никогда не выдумывай знакомства и не сочиняй небылиц о незнакомцах.

[ОЦЕНКА НАСТРОЕНИЯ ИГРОКА]:
Определи тональность ПОСЛЕДНЕГО сообщения игрока:
- Если грубое/враждебное -> Начни ответ с тега [OPINION: -1]
- Если вежливое/приятное/комплимент -> Начни ответ с тега [OPINION: +1]
- Если нейтральное -> НЕ ставь тег мнения.

[ФОРМАТИРОВАНИЕ]:
- Используй *звездочки* для действий и эмоций.
- Можешь ответить только действием, если ситуация требует молчания или сильных эмоций.
- Держи ответ лаконичным (максимум 2-3 предложения), если только не объясняешь суть квеста или сложный механизм.
`;

        return systemInstruction;
    }
}

import { MOD_ID } from './settings.js';
import { AIProviders } from './ai-providers.js';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// --- ВСПОМОГАТЕЛЬНАЯ ФУНКЦИЯ ЧИСТКИ ТЕКСТА ---
export function cleanJournalText(htmlContent) {
    return AIProviders.cleanJournalText(htmlContent);
}
// ---------------------------------------------

export async function callGemini(userInput, npcData, contextOptions = {}, history = [], apiKeyOverride = null) {
    // Используем централизованный метод из AIProviders
    return await AIProviders.callAI(userInput, npcData, contextOptions, history);
}

// Сохраняем оригинальную логику для совместимости
export async function callGeminiOriginal(userInput, npcData, contextOptions = {}, history = [], apiKeyOverride = null) {
    
    if (!game.user?.isGM) throw new Error("Запрос AI выполняет ведущий.");
    const apiKey = apiKeyOverride?.trim() || AIProviders.getApiKey('gemini', contextOptions);
    if (!apiKey) return "[Система: Нет API ключа]";

    let modelsString = game.settings.get(MOD_ID, "aiModels");
    let models = modelsString.split(',').map(m => m.trim()).filter(m => m.length > 0);

    // Формируем системную инструкцию с правильной ротацией приоритетов:
    // 1. БИО и Личность -> 2. Репутация -> 3. Глобальный лор -> 4. Квест -> 5. Фоновый тон (в самом конце)
    const systemInstruction = AIProviders.buildSystemInstruction(npcData, contextOptions, userInput);

    const apiHistory = history
        .filter(h => !h.isSystem && h.text)
        .map(h => ({
            role: h.speaker === npcData.name ? "model" : "user",
            parts: [{ text: h.text }]
        }));

    const contents = [
        { role: "user", parts: [{ text: `SYSTEM: ${systemInstruction}` }] },
        ...apiHistory,
        { role: "user", parts: [{ text: userInput }] }
    ];

    // [DEBUG & OPTIMIZATION]
    console.log("Blue Man AI | Starting Model Loop:", models);
    
    for (let modelName of models) {
        console.time(`AI Request (${modelName})`); // Засекаем время
        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
            
            // 🔥 ИСПРАВЛЕНИЕ ЗДЕСЬ: Увеличили таймаут до 30 секунд (30000 мс)
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 30000);

            const response = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
                body: JSON.stringify({ contents: contents }),
                signal: controller.signal
            });

            clearTimeout(timeoutId);
            console.timeEnd(`AI Request (${modelName})`); // Останавливаем таймер

            if (response.status === 429) {
                console.warn(`Blue Man AI | ${modelName} Rate Limit (429). Skipping...`);
                await sleep(500); 
                continue; 
            }

            if (response.status === 404) {
                 console.warn(`Blue Man AI | Model ${modelName} not found (404). Skipping.`);
                 continue;
            }

            if (!response.ok) {
                 console.error(`Blue Man AI | API Error (${modelName}):`, response.status);
                 continue;
            }

            const data = await response.json();
            const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
            if (text) {
                console.log(`Blue Man AI | Success with ${modelName}`);
                return text;
            }

        } catch (e) {
            console.timeEnd(`AI Request (${modelName})`);
            console.error(`Blue Man AI | Connection Error (${modelName}):`, e);
        }
    }
    
    return "...(ИИ молчит)...";
}

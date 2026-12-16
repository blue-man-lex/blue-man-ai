import { BlueManApplication } from '../ui/applications.js';
import { MOD_ID } from '../../core/settings.js';
import { BlueManFlagHandler, rewardLootVersion } from '../../core/flag-handler.js';

export class BlueManRewardDialog extends BlueManApplication {
    constructor(npcToken, isBoardReward = false) {
        super();
        this.npcToken = npcToken;
        this.isBoardReward = isBoardReward; // Флаг для доски объявлений
    }

    static DEFAULT_OPTIONS = {
        id: 'blue-man-reward-dialog-{id}',
        classes: ["blue-man-ai-window"],
        window: { title: "Сундук с наградой", resizable: true },
        position: { width: 350, height: 300 }
    };

    static PARTS = {
        body: { template: 'modules/blue-man-ai/templates/reward-dialog.html' }
    };
    // [NEW] Карта цветов редкости (WoW Style)
    _getRarityColor(rarity) {
        const map = {
            "common": "#9e9e9e",       // Серый (Обычный)
            "uncommon": "#1eff00",     // Зеленый (Необычный)
            "rare": "#0070dd",         // Синий (Редкий)
            "veryRare": "#a335ee",     // Фиолетовый (Очень редкий)
            "legendary": "#ffd700",    // Золотой/Желтый (Легендарный)
            "artifact": "#ff8000"      // Оранжевый (Артефакт)
        };
        // Если редкости нет или она кривая - возвращаем серый
        return map[rarity] || "#9e9e9e"; 
    }

    getContextData() {
        // Читаем актуальные предметы из флага токена или актера
        const doc = this.npcToken?.document || this.npcToken;
        const rawLoot = (doc?.getFlag ? doc.getFlag(MOD_ID, 'questLoot') : null)
            || (this.npcToken?.actor?.getFlag ? this.npcToken.actor.getFlag(MOD_ID, 'questLoot') : null)
            || [];
        
        // Обогащаем данные цветами редкости
        const enrichedLoot = rawLoot.map(itemEntry => {
            // В D&D5e редкость лежит в item.system.rarity
            const rarity = itemEntry.data?.system?.rarity || "common";
            const color = this._getRarityColor(rarity);
            
            return {
                ...itemEntry,
                rarityColor: color,
                // Добавляем свечение (Glow) для всего, что выше "Обычного"
                hasGlow: rarity !== "common"
            };
        });

        return {
            items: enrichedLoot,
            lootVersion: rewardLootVersion(rawLoot)
        };
    }

    async _onRender(context, options) {
        await super._onRender(context, options);
        const html = $(this.element);

        // КЛИК ПО ПРЕДМЕТУ (ЗАБРАТЬ)
        html.find('.claim-item-btn').click(async (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            
            const index = Number(ev.currentTarget.dataset.index);
            const version = Number(ev.currentTarget.dataset.version);

            // Проверяем персонажа игрока: сначала активный чар, затем выделенный токен, затем первый доступный токен игрока
            const actor = game.user.character 
                || canvas.tokens?.controlled?.[0]?.actor 
                || (game.user.isGM ? canvas.tokens?.placeables?.find(t => t.actor?.hasPlayerOwner)?.actor : null);

            if (!actor) {
                return ui.notifications.warn("У вас нет активного персонажа (Character) или выбранного токена, чтобы забрать награду.");
            }
            
            // ID актера-болванки или токена НПС в любом случае лежит в this.npcToken.id
            const container = this.npcToken.document ?? this.npcToken;
            ev.currentTarget.disabled = true;
            try {
                const item = await BlueManFlagHandler.requestClaimReward(container.uuid, index, version, actor.uuid);
                if (item) ui.notifications.info(`Предмет «${item}» получен.`);
                await this.render();
            } finally {
                ev.currentTarget.disabled = false;
            }
        });

        html.find('.close-btn').click(() => this.close());
    }

    // Метод для обновления окна в реальном времени (вызывается из хука updateToken)
    updateItems(loot) {
        void this.render();
    }
}

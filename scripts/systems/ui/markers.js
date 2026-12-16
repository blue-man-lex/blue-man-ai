import { MOD_ID } from '../../core/settings.js';
import { BlueManSystemManager } from '../adapters/system-manager.js';

export class BlueManMarkers {
    static init() {
        Hooks.on('refreshToken', (token) => {
            if (token.actor && (token.actor.type === "npc" || token.actor.type === "mook")) {
                 this.drawMarker(token);
            }
        });
    }

    static drawMarker(token) {
        const visibility = game.settings.get(MOD_ID, "markerVisibility");
        if (visibility === "none") return this.clearMarker(token);
        if (visibility === "gm" && !game.user.isGM) return this.clearMarker(token);

        const adapter = BlueManSystemManager.adapter;
        if (!adapter) return;

        const bioData = adapter.getBio(token.actor);
        const bio = (bioData.full || "").toLowerCase();
        const cleanBio = bio.replace(/<[^>]*>/g, " ");

        let icon = null;
        let color = 0xFFFFFF;

        // Логика
        if (cleanBio.includes("квест") || cleanBio.includes("quest") || cleanBio.includes("задание")) {
            icon = "?";
            color = 0x00A1FF; // Голубой
        } else if (cleanBio.includes("секрет") || cleanBio.includes("secret")) {
            icon = "!";
            color = 0xFFD700; // Золотой
        }

        // 3. Отрисовка
        if (icon) {
            this.renderPixiMarker(token, icon, color);
        } else {
            this.clearMarker(token);
        }
    }

    static renderPixiMarker(token, text, bgColor) {
        // Если маркер уже есть и он правильный - не перерисовываем лишний раз (оптимизация)
        const existing = token.getChildByName("blue-man-marker");
        if (existing) {
             const existingText = existing.children[1]; // Текст - второй ребенок
             // Если текст и цвет не изменились, выходим
             if (existingText && existingText.text === text) return;
        }
        
        // Если старый или неправильный - удаляем
        this.clearMarker(token);

        const container = new PIXI.Container();
        container.name = "blue-man-marker";

        const radius = 12;

        // Проверка версии PIXI (в v8 появился shape-first подход и методы типа .circle)
        const isPixiV8 = typeof PIXI.Graphics.prototype.circle === 'function';

        const bg = new PIXI.Graphics();
        if (isPixiV8) {
            bg.circle(0, 0, radius)
              .fill({ color: bgColor, alpha: 1 })
              .stroke({ width: 2, color: 0x000000, alpha: 1 });
            bg.filters = [new PIXI.BlurFilter({ strength: 0.5 })];
        } else {
            bg.lineStyle(2, 0x000000, 1); 
            bg.beginFill(bgColor, 1);    
            bg.drawCircle(0, 0, radius);
            bg.endFill();
            bg.filters = [new PIXI.BlurFilter(0.5)]; 
        }

        // 2. Текст (Символ)
        let pixiText;
        if (isPixiV8) {
            pixiText = new PIXI.Text({
                text: text,
                style: {
                    fontFamily: "Arial", 
                    fontSize: 18,
                    fill: "#FFFFFF",
                    fontWeight: "900", // Самый жирный
                    stroke: { color: "#000000", width: 3 },
                    align: "center"
                }
            });
        } else {
            const style = new PIXI.TextStyle({
                fontFamily: "Arial", 
                fontSize: 18,
                fill: "#FFFFFF",
                fontWeight: "900", // Самый жирный
                stroke: "#000000",
                strokeThickness: 3,
                align: "center"
            });
            pixiText = new PIXI.Text(text, style);
        }

        pixiText.anchor.set(0.5); 
        pixiText.y = 1; // Центровка по вертикали

        container.addChild(bg);
        container.addChild(pixiText);

        // 3. Позиция (Правый верхний угол)
        container.x = token.w - radius; 
        container.y = radius;           

        // 4. Анимация
        if (game.gsap) {
            container.y = 0; 
            game.gsap.to(container, {
                y: 5, 
                duration: 2.0,
                yoyo: true,
                repeat: -1,
                ease: "sine.inOut"
            });
            container.position.set(token.w - radius, radius - 5); 
        }

        token.addChild(container);
    }

    static clearMarker(token) {
        const existing = token.getChildByName("blue-man-marker");
        if (existing) {
            if (game.gsap) game.gsap.killTweensOf(existing);
            token.removeChild(existing);
            existing.destroy();
        }
    }
}
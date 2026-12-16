/**
 * Blue Man AI - System Adapter Base Class
 * Базовый класс для извлечения данных из любых игровых систем (System Agnostic).
 */
export class SystemAdapter {
    constructor() {
        this.id = "generic";
    }

    /**
     * Возвращает основные ментальные характеристики для ИИ (INT, WIS, CHA)
     */
    getAbilities(actor) {
        const sys = actor?.system || {};
        const getVal = (paths, fallback = 10) => {
            for (const p of paths) {
                const parts = p.split(".");
                let curr = sys;
                for (const part of parts) {
                    curr = curr?.[part];
                }
                if (typeof curr === "number") return curr;
                if (typeof curr?.value === "number") return curr.value;
                if (typeof curr?.total === "number") return curr.total;
            }
            return fallback;
        };

        return {
            int: getVal(["abilities.int", "stats.int", "attributes.int", "abilities.intelligence", "characteristics.int", "attributes.reason", "attributes.intellect"]),
            wis: getVal(["abilities.wis", "stats.wis", "attributes.wis", "abilities.wisdom", "characteristics.wis", "attributes.wits", "attributes.perception"]),
            cha: getVal(["abilities.cha", "stats.cha", "attributes.cha", "abilities.charisma", "characteristics.cha", "attributes.presence", "attributes.cool"])
        };
    }

    /**
     * Возвращает значения навыков для социальных поединков
     */
    getSkillValue(actor, skillId) {
        const sys = actor?.system || {};
        const skill = sys.skills?.[skillId];
        if (typeof skill === "number") return skill;
        if (typeof skill?.total === "number") return skill.total;
        if (typeof skill?.mod === "number") return skill.mod;
        if (typeof skill?.value === "number") return skill.value;
        return 0;
    }

    getPassiveSkill(actor, skillId) {
        const mod = this.getSkillValue(actor, skillId);
        return 10 + mod;
    }

    getSpellSchoolLabel(spell) {
        return "Spell";
    }

    getSkillLabel(skillId) {
        return skillId;
    }

    getSkillRollFormula(mod) {
        return `1d20 + ${mod}`;
    }

    isCritSuccess(roll) {
        return (roll.terms[0]?.results?.[0]?.result || 0) === 20;
    }

    isCritFail(roll) {
        return (roll.terms[0]?.results?.[0]?.result || 0) === 1;
    }

    /**
     * Возвращает боевые параметры (HP, AC, Тип, Резисты)
     */
    getCombatStats(actor) {
        const sys = actor?.system || {};
        const hpVal = sys.attributes?.hp?.value ?? sys.derivedStats?.hp?.value ?? sys.hp?.value ?? sys.health?.value ?? 10;
        const hpMax = sys.attributes?.hp?.max ?? sys.derivedStats?.hp?.max ?? sys.hp?.max ?? sys.health?.max ?? 10;
        const ac = sys.attributes?.ac?.value ?? sys.ac?.value ?? sys.armor?.value ?? sys.attributes?.ac ?? 10;

        return {
            hp: `${hpVal}/${hpMax}`,
            ac: ac,
            type: actor?.type || "Unknown",
            res: "None",
            imm: "None",
            vuln: "None"
        };
    }

    /**
     * Извлекает биографию и секрет из актера (проверяет распространенные поля систем)
     */
    getBio(actor, token = null) {
        const sys = actor?.system || {};
        const bioCandidates = [
            sys.details?.biography?.value,
            sys.details?.biography,
            sys.details?.notes,
            sys.biography?.value,
            sys.biography,
            sys.description?.value,
            sys.description,
            sys.notes?.value,
            sys.notes,
            sys.information?.notes,
            sys.information?.history
        ];

        if (token) {
            const tokenDoc = token.document || token;
            if (tokenDoc?.notes) bioCandidates.push(tokenDoc.notes);
        }

        let rawBio = "";
        for (const candidate of bioCandidates) {
            if (typeof candidate === "string" && candidate.trim().length > 0) {
                rawBio += " " + candidate;
            } else if (candidate && typeof candidate.value === "string") {
                rawBio += " " + candidate.value;
            }
        }

        const cleanBio = rawBio.replace(/<\/?[^>]+(>|$)/g, " ").trim();
        const secretMatch = cleanBio.match(/(?:Секрет|Secret)[\s:\-.,;]*([^\.\n!?]+)/i);

        return {
            full: cleanBio.substring(0, 2000) || "No biography.",
            secret: secretMatch ? secretMatch[1].trim() : "None"
        };
    }

    getLanguages(actor) {
        const sys = actor?.system || {};
        const langs = sys.traits?.languages?.value || sys.languages?.value || sys.languages || [];
        if (Array.isArray(langs) && langs.length > 0) {
            return langs.map(l => String(l));
        }
        return ["Common"];
    }

    getCurrencyString(actor) {
        const curCfg = this.getCurrencyConfig(actor);
        const parts = [];
        for (const [k, d] of Object.entries(curCfg)) {
            if (d.max > 0) parts.push(`${d.max} ${k.toUpperCase()}`);
        }
        return parts.length > 0 ? parts.join(", ") : "0 coins";
    }

    getCurrencyConfig(actor) {
        const cur = actor?.system?.currency || actor?.system?.wealth;
        if (cur && typeof cur === "object") {
            const cfg = {};
            for (const [k, v] of Object.entries(cur)) {
                const val = typeof v === "number" ? v : (typeof v?.value === "number" ? v.value : 0);
                cfg[k] = { label: k.toUpperCase(), max: val, icon: "fas fa-coins" };
            }
            if (Object.keys(cfg).length > 0) return cfg;
        } else if (typeof cur === "number") {
            return {
                coins: { label: "Coins", max: cur, icon: "fas fa-coins" }
            };
        }
        return {
            gp: { label: "Currency", max: 0, icon: "fas fa-coins" }
        };
    }

    updateCurrency(actor, deltaMap) {
        if (!actor?.system) return {};
        // Если валюта просто число:
        if (typeof actor.system.currency === "number") {
            const current = actor.system.currency || 0;
            const delta = Number(Object.values(deltaMap)[0] || 0);
            return { "system.currency": Math.max(0, current + delta) };
        }
        // Если валюта объект:
        if (actor.system.currency && typeof actor.system.currency === "object") {
            const updateData = {};
            for (const [rawK, delta] of Object.entries(deltaMap)) {
                const k = String(rawK).toLowerCase();
                const curVal = actor.system.currency[k];
                if (typeof curVal === "number") {
                    updateData[`system.currency.${k}`] = Math.max(0, curVal + Number(delta || 0));
                } else if (curVal && typeof curVal.value === "number") {
                    updateData[`system.currency.${k}.value`] = Math.max(0, curVal.value + Number(delta || 0));
                }
            }
            if (Object.keys(updateData).length > 0) return updateData;
        }
        return {};
    }

    /**
     * Возвращает предметы, пригодные для передачи/торговли (исключая фиты, заклинания, эффекты)
     */
    getTransferableItems(actor) {
        if (!actor?.items) return [];
        const nonItemTypes = [
            "feat", "spell", "effect", "class", "subclass", "background", 
            "race", "skill", "action", "feature", "talent", "ancestry", "heritage", "condition"
        ];
        return actor.items.filter(i => !nonItemTypes.includes(i.type));
    }

    getInventoryList(actor) {
        const items = this.getTransferableItems(actor);
        return items.map(i => {
            const qty = i.system?.quantity ?? 1;
            return qty > 1 ? `${i.name} (x${qty})` : i.name;
        });
    }
    
    isMerchant(tokenDoc) {
        return false;
    }
}

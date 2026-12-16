const marker = Symbol.for("blue-man-ai.bubble-diagnostic");
if (globalThis[marker]) {
  ui.notifications.info("Проверка уже идёт. Отправьте реплику из окна Blue Man AI.");
  return;
}
if (!canvas.ready || !canvas.hud?.bubbles) {
  ui.notifications.warn("Откройте сцену на этом клиенте и запустите макрос снова.");
  return;
}

const moduleId = "blue-man-ai";
const eventName = "module.blue-man-ai";
const hud = canvas.hud.bubbles;
const originalSay = hud.say;
const selected = canvas.tokens.controlled[0];
const module = game.modules.get(moduleId);
const report = [
  "Foundry " + game.version + " | Blue Man AI " + (module?.version ?? "не найден") + (module?.active ? " (активен)" : " (выключен)"),
  "Клиент: " + game.user.name + " (" + (game.user.isGM ? "ведущий" : "игрок") + ")",
  "Сцена: " + canvas.scene.name + " | активный ведущий: " + (game.users.activeGM?.name ?? "нет"),
  "Облака чата: " + game.settings.get("core", "chatBubbles") + " | камера: " + game.settings.get("core", "chatBubblesPan")
];
const started = performance.now();
const log = message => report.push(((performance.now() - started) / 1000).toFixed(1) + " с | " + message);
const tokenName = data => game.scenes.get(data.sceneId)?.tokens.get(data.tokenId)?.name ?? data.tokenId ?? "без токена";

function onSocket(packet) {
  const [action, data] = packet?.args ?? [];
  if (packet?.handlerName === "command" && action?.action === "dialogue") {
    log("SocketLib: команда диалога поступила на клиент (" + tokenName(action.data ?? {}) + ").");
  }
  if (packet?.handlerName === "event" && action === "showBubble" && data
    && (!Array.isArray(packet.recipient) || packet.recipient.includes(game.user.id))) {
    log("SocketLib: получено облачко для " + tokenName(data) + ".");
  }
}

async function trackedSay(token, text, options) {
  const name = token?.name ?? "без токена";
  const probe = text === "Проверка облачка Blue Man AI";
  const source = probe ? "Прямой тест" : "HUD";
  log(source + ": вызов для " + name + " (видимость токена: " + token?.visible + ").");
  try {
    const bubble = await originalSay.call(this, token, text, options);
    if (!bubble?.isConnected) {
      log(source + ": для " + name + " элемент облачка не добавлен.");
      return bubble;
    }
    const bounds = bubble.getBoundingClientRect();
    const onScreen = bounds.width > 0 && bounds.height > 0 && bounds.left < innerWidth && bounds.right > 0
      && bounds.top < innerHeight && bounds.bottom > 0;
    log(source + ": облачко " + name + " добавлено. " + (onScreen ? "в пределах экрана." : "за пределами экрана или без размера."));
    return bubble;
  } catch (error) {
    log(source + ": ошибка отрисовки для " + name + " (" + (error?.name ?? "Error") + ").");
    throw error;
  }
}

const hook = Hooks.on("updateToken", (token, change) => {
  const history = change.flags?.[moduleId]?.chatHistory;
  if (Array.isArray(history)) log("Журнал диалога обновился у " + token.name + " (реплик: " + history.length + ").");
});

globalThis[marker] = true;
hud.say = trackedSay;
game.socket.on(eventName, onSocket);
try {
  ui.notifications.info("Диагностика облачков запущена на 30 секунд. Отправьте реплику из окна Blue Man AI.");
  if (selected) {
    void hud.say(selected, "Проверка облачка Blue Man AI", { pan: false })
      .catch(() => {});
  } else {
    log("Прямой тест пропущен: на этом клиенте не выбран токен.");
  }
  await new Promise(resolve => setTimeout(resolve, 30_000));
} finally {
  Hooks.off("updateToken", hook);
  game.socket.off(eventName, onSocket);
  if (hud.say === trackedSay) hud.say = originalSay;
  delete globalThis[marker];
}

const result = document.createElement("textarea");
result.rows = 13;
result.readOnly = true;
result.setAttribute("aria-label", "Отчёт диагностики облачков");
result.textContent = report.join("\n");
await foundry.applications.api.DialogV2.prompt({
  window: { title: "Диагностика облачков Blue Man AI" },
  position: { width: 690 },
  content: result.outerHTML,
  ok: { label: "Закрыть" },
  rejectClose: false
});

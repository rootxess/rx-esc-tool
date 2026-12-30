"""Отправляет APK выпуска в тему Telegram и закрепляет пост. Текст берёт из описания выпуска на GitHub."""
import html, json, os, pathlib, re, subprocess, sys

CAPTION, MESSAGE = 1024, 4096  # пределы Telegram для подписи к файлу и для сообщения
# Эмодзи только в Telegram: описание выпуска показывает ещё и приложение
ICONS = {
    "Что есть": "✨", "Новое": "✨", "Исправлено": "🛠", "Как проверить": "🧪",
    "Контроллеры": "🛴", "FTESC": "🛴", "FarDriver": "🏍", "Данные": "📊", "Приборы": "🏁", "Настройки": "🎛",
    "Копии": "💾", "Ошибки": "🚨", "Bluetooth": "📶", "Обновление": "🔄",
}


def to_html(md):
    s = html.escape(md.replace("\r\n", "\n").strip(), quote=False)
    s = re.sub(r"^#+ +(.+)$", r"<b>\1</b>", s, flags=re.M)
    s = re.sub(r"^[-*] +", "• ", s, flags=re.M)
    s = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", s)
    s = re.sub(r"^(?:• )?<b>([^<:]+)(:?)</b>", lambda m: f"{ICONS[m[1]]} {m[0].removeprefix('• ')}" if m[1] in ICONS else m[0], s, flags=re.M)
    s = re.sub(r"^(\d)\. ", "\\1\ufe0f\u20e3 ", s, flags=re.M)
    s = re.sub(r"^&gt; (.+)$", r"<blockquote>⚠️ \1</blockquote>", s, flags=re.M)
    return re.sub(r"\[([^\]]+)\]\((https?://[^)\s\"]+)\)", r'<a href="\2">\1</a>', s)


def size(text):
    plain = html.unescape(re.sub(r"<[^>]+>", "", text))
    return len(plain.encode("utf-16-le")) // 2


def split(title, body):
    """Подпись к файлу и отдельное сообщение, если всё вместе в подпись не помещается."""
    head = f"🚀 <b>{html.escape(title, quote=False)}</b>"
    text = to_html(body)
    full = f"{head}\n{text}".strip()
    if size(full) <= CAPTION: return full, None
    if size(text) > MESSAGE: sys.exit(f"Описание выпуска длиннее {MESSAGE} знаков, Telegram его не примет")
    return head, text


def call(method, fields, file=None):
    cmd = ["curl", "-sS", "--max-time", "180", f"https://api.telegram.org/bot{os.environ['TELEGRAM_BOT_TOKEN']}/{method}"]
    for key, value in fields.items(): cmd += ["--form-string", f"{key}={value}"]
    if file: cmd += ["-F", f"document=@{file}"]
    answer = json.loads(subprocess.run(cmd, capture_output=True, text=True, check=True).stdout)
    if not answer.get("ok"): sys.exit(f"Telegram не принял {method}: {answer.get('description')}")
    return answer["result"]


def main():
    if not os.environ.get("TELEGRAM_BOT_TOKEN"): sys.exit("В настройках репозитория нет секрета TELEGRAM_BOT_TOKEN")
    files = list(pathlib.Path(sys.argv[1]).glob("*.apk"))
    if len(files) != 1: sys.exit(f"В выпуске должен быть один APK, найдено: {len(files)}")
    release = json.loads(pathlib.Path(os.environ["GITHUB_EVENT_PATH"]).read_text("utf-8"))["release"]
    url = release["html_url"]
    links = f"📦 [Выпуск на GitHub]({url})\n💻 [Страница проекта]({url.split('/releases/')[0]})"
    caption, message = split(release["name"] or release["tag_name"], f"{(release['body'] or '').strip()}\n\n{links}")
    where = {"chat_id": os.environ["CHAT"], "message_thread_id": os.environ["TOPIC"], "parse_mode": "HTML"}
    post = call("sendDocument", {**where, "caption": caption}, files[0])
    if message: call("sendMessage", {**where, "text": message})
    call("pinChatMessage", {"chat_id": os.environ["CHAT"], "message_id": post["message_id"]})
    print("Пост", post["message_id"], "отправлен и закреплён")


if __name__ == "__main__": main()

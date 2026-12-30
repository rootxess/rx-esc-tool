"""Отправляет APK выпуска в тему Telegram и закрепляет пост. Текст берёт из описания выпуска на GitHub.

Если задан POST, меняет текст уже отправленного поста с этим номером.
"""
import html, json, os, pathlib, re, subprocess, sys

CAPTION, MESSAGE = 1024, 4096  # пределы Telegram для подписи к файлу и для сообщения


def to_html(md):
    s = html.escape(md.replace("\r\n", "\n").strip(), quote=False)
    s = re.sub(r"^#+ +(.+)$", r"<b>\1</b>", s, flags=re.M)
    s = re.sub(r"^[-*] +", "• ", s, flags=re.M)
    s = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", s)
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
    release = json.loads(pathlib.Path("release.json").read_text("utf-8"))
    url = release["html_url"]
    links = f"📦 [Выпуск на GitHub]({url})\n💻 [Страница проекта]({url.split('/releases/')[0]})"
    caption, message = split(release["name"] or release["tag_name"], f"{(release['body'] or '').strip()}\n\n{links}")
    if os.environ.get("POST"):
        if message: sys.exit("Текст не помещается в подпись к файлу, поправьте описание выпуска")
        call("editMessageCaption", {"chat_id": os.environ["CHAT"], "message_id": os.environ["POST"], "parse_mode": "HTML", "caption": caption})
        return print("Пост", os.environ["POST"], "исправлен")
    files = list(pathlib.Path(sys.argv[1]).glob("*.apk"))
    if len(files) != 1: sys.exit(f"В выпуске должен быть один APK, найдено: {len(files)}")
    where = {"chat_id": os.environ["CHAT"], "message_thread_id": os.environ["TOPIC"], "parse_mode": "HTML"}
    post = call("sendDocument", {**where, "caption": caption}, files[0])
    if message: call("sendMessage", {**where, "text": message})
    call("pinChatMessage", {"chat_id": os.environ["CHAT"], "message_id": post["message_id"]})
    print("Пост", post["message_id"], "отправлен и закреплён")


if __name__ == "__main__": main()

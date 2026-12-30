"""Flipsky FTESC без железа: разбор кадров, настройки прошивок 1.0-1.7, второй контроллер по CAN, определение мотора.
Собрано по описанию протокола V1.6 и таблицам программы 1.7. С живым контроллером не сверено.
Отвечает ли прошивка старше 1.6 на чтение настроек 09 и 0A, неизвестно: noset=1 изображает ту, что молчит.
Bluetooth здесь нет, он в fake_ble.py: got() принимает байты и отдаёт [(задержка мс, кадр)], poll() отдаёт кадры потока."""
import json, pathlib, struct
from ride import CELLS, Ride, crc16

DATA = pathlib.Path(__file__).resolve().parent.parent / "data"
FMT = {"u8": "B", "s8": "b", "u16": "H", "s16": "h", "u32": "I", "s32": "i", "f32": "f"}
POLES = 15
DRIVE = {3: "Duty", 4: "ток", 5: "ток с передачей", 6: "торможение", 0x20: "ток с передачей", 0x25: "ток D", 0x26: "положение", 0x27: "обороты"}
FLASH = {0x13: "загрузчик", 0x16: "стирание", 0x18: "прошивка", 0x22: "проверка шифра"}
FAILS = {1: "число банок не совпало", 2: "ошибка контроллера", 3: "сопротивление и индуктивность", 4: "датчики Холла", 5: "магнитный поток"}


def tables():
    """Прошивка -> (поля блоков, описания полей). Старые записаны как отличия от 1.7."""
    base = {p["key"]: p for p in json.loads((DATA / "flipsky-1.7.json").read_text("utf-8"))}
    wire = json.loads((DATA / "flipsky-1.7-wire.json").read_text("utf-8"))
    out = {"1.7": (wire, base)}
    for name, blocks in json.loads((DATA / "flipsky-older.json").read_text("utf-8")).items():
        out[name] = ({b: {"marker": wire[b]["marker"], "fields": [r[:3] for r in rows]} for b, rows in blocks.items()},
                     {r[0]: base.get(r[0], {}) | (r[3] if len(r) > 3 else {}) for rows in blocks.values() for r in rows})
    return out


def frame(info):
    head = struct.pack(">BB", 0xAA, len(info)) if len(info) < 256 else struct.pack(">BH", 0xBB, len(info))
    return head + info + struct.pack(">H", crc16(info)) + b"\xdd"


def unframe(buf):
    """Возвращает (посылки, остаток, сколько байт выброшено)."""
    out, bad, i = [], 0, 0
    while i < len(buf):
        head = {0xAA: 2, 0xBB: 3}.get(buf[i])
        if head:
            if len(buf) - i < head: break
            n = int.from_bytes(buf[i + 1:i + head], "big"); end = i + head + n + 3
            if 0 < n <= 1024:
                if len(buf) < end: break
                info = buf[i + head:end - 3]
                if buf[end - 1] == 0xDD and crc16(info) == int.from_bytes(buf[end - 3:end - 1], "big"): out.append(bytes(info)); i = end; continue
        i += 1; bad += 1
    return out, bytes(buf[i:]), bad


def whole(x): return int(x + .5) if x >= 0 else -int(-x + .5)   # половина от нуля, как в программе Flipsky


class Table:
    def __init__(s, wire, params):
        s.wire, s.params = wire, params
        s.size = {b: 4 + sum(struct.calcsize(FMT[ty]) for _, ty, _ in w["fields"]) for b, w in wire.items()}

    def pack(s, block, values):
        """values в тех единицах, что в таблице приложения; в кадр уходит число контроллера."""
        b = bytes.fromhex(s.wire[block]["marker"])
        for key, ty, mul in s.wire[block]["fields"]:
            x = values[key] / s.params[key].get("scale", 1); b += struct.pack(">" + FMT[ty], x if ty == "f32" else whole(x * mul))
        return b

    def unpack(s, block, b):
        if len(b) != s.size[block] or b[:4] != bytes.fromhex(s.wire[block]["marker"]): raise ValueError(f"блок {block}: маркер или длина {len(b)} вместо {s.size[block]}")
        out, i = {}, 4
        for key, ty, mul in s.wire[block]["fields"]:
            x, = struct.unpack_from(">" + FMT[ty], b, i); i += struct.calcsize(FMT[ty]); out[key] = float("%.7g" % (x / mul * s.params[key].get("scale", 1)))
        return out


TABLES = {name: Table(*t) for name, t in tables().items()}


class Esc(Ride):
    """Один контроллер. Переключатели: mute=1 молчит, power=0 обесточен, noack=1 пишет без ответа, ignore=1 отвечает, но не пишет,
    noset=1 не отвечает на чтение настроек, fw=1.4 меняет прошивку и сбрасывает настройки."""
    def __init__(s, ident, name, say):
        super().__init__(); s.home, s.name, s.say = ident, name, say
        s.mute = s.noack = s.ignore = s.noset = 0; s._fw = "1.7"; s.power = 1; s.dead_till = 0; s.stream = None; s.busy_till = 0
        s.ident_sec, s.ident_fail, s.ident_stop = 12, 0, 0   # ident_stop=1: ток 0 прерывает определение; умеет ли это живой, неизвестно
        s.reset()

    @property
    def fw(s): return s._fw

    @fw.setter
    def fw(s, x): s._fw = str(x or "1.7"); s.reset(); s.say(s.name, "прошивка", s._fw)

    @property
    def table(s): return TABLES.get(s._fw, TABLES["1.7"])

    def reset(s):
        s.v = {k: float(p["default"]) for k, p in s.table.params.items()} | {"ftesc_id": float(s.home)}
        if "battery_cells_series" in s.v: s.v["battery_cells_series"] = float(CELLS)

    def alive(s, t): return s.power and not s.mute and t >= s.dead_till

    def telemetry(s, t, long=False):
        n = s.now(t); spin = 4000 * (t < s.busy_till) or n["rpm"] * POLES; i32 = lambda x: int(x * 1e6)
        d = struct.pack(">BBhiiihhhhi", int(s.v["ftesc_id"]), int(s.fault), int(n["volts"] * 100), i32(n["amps"]), i32(n["phase"]), int(spin), int(n["duty"] * 1e4), int(n["tfet"] * 100), int(n["tmot"] * 100), 1800, i32(t * 50 % 360))
        return b"\0" + d + (bytes(16) if long else b"")

    def handle(s, p, t):
        """Команда этому контроллеру. Возвращает [(мс, посылка)]."""
        c, d = p[0], p[1:]
        if not s.alive(t): return []
        if c == 0: return [(5, s.telemetry(t))]
        if c == 0x11: return [(5, bytes((c, *map(int, s.fw.split(".")), 0xEF)) + b"FT85BD\0" + bytes((s.home,)))]
        if c == 0x21: return [(5, bytes((c,)) + bytes(range(s.home, s.home + 12)))]
        if c == 0x19: return [(5, p[:1])]
        if c == 0x0D: return [(5, struct.pack(">Bi", c, int(s.now(t)["throttle"] * 1e6)))]
        if c == 0x0E:
            n = s.now(t); return [(5, struct.pack(">B6i", c, int((.85 + 2.5 * n["throttle"]) * 1e6), 850000, 0, 0, int(n["rpm"] * POLES), int(n["phase"] * 1e6)))]
        if c in (0x09, 0x0A, 0x1C) and s.noset: return []
        if c == 0x09: return [(20, p[:1] + s.table.pack("motor", s.v))]
        if c == 0x0A: return [(20, p[:1] + s.table.pack("control", s.v))]
        if c == 0x1C: return [(30, p[:1] + s.table.pack("motor", s.v) + s.table.pack("control", s.v))]
        if c in (0x07, 0x1B): return s.write(c, d)
        if c == 0x1D: s.say(s.name, "сброс к заводским"); s.reset(); s.dead_till = t + 2; s.stream = None; return [(5, p[:1])]
        if c == 0x23: s.say(s.name, "перезагрузка"); s.dead_till = t + 2; s.stream = None; return []
        if c in DRIVE:
            zero = c == 4 and d == bytes(4)
            if zero and s.ident_stop and t < s.busy_till: s.busy_till = 0; s.say(s.name, "определение остановлено"); return [(20, b"\x0fStopped\0")]
            on = s.v["input_signal_type"] == 0; s.say(s.name, "КОМАНДА МОТОРУ", DRIVE[c], d.hex(" "), "" if on else "не принята: вход не OFF"); return []
        if c in FLASH: s.say(s.name, "ОПАСНО, приложение прислало команду прошивки", hex(c), FLASH[c]); return []
        s.say(s.name, "незнакомая команда", p[:16].hex(" ")); return []

    def write(s, c, d):
        try:
            n = s.table.size["motor"]; new = s.table.unpack("motor", d[:n])
            if len(d) > n: new |= s.table.unpack("control", d[n:])
        except ValueError as e: s.say(s.name, "запись отброшена:", e); return []
        diff = {k: x for k, x in new.items() if abs(x - s.v[k]) > 1e-6 * max(1, abs(x))}
        for k, x in diff.items(): s.say(s.name, "запись", k, f"{s.v[k]:g} -> {x:g}", "ПРОПУЩЕНА" if s.ignore else "")
        s.say(s.name, f"принято полей {len(new)}, изменилось {len(diff)}")
        if not s.ignore: s.v |= new
        return [] if s.noack else [(60, bytes((c,)))]

    def identify(s, cells):
        """Итог определения: номер отказа или 0. Удачный итог меняет настройки."""
        bad = int(s.ident_fail) or (2 if s.fault else 1 if cells != CELLS else 0)
        if not bad: s.v |= {k: x for k, x in dict(motor_r=18.5, motor_ld=62.0, motor_lq=74.0, motor_flux=14.2, startup_mode=2.0, battery_cells_series=float(cells)).items() if k in s.v}
        return bad


class Flipsky:
    """Главный контроллер на Bluetooth и ведомый за ним по CAN."""
    SERVICE, WRITE, NOTIFY, PART = 0xFFF0, 0xFFF2, 0xFFF1, 20

    def __init__(s, say=print, one=False):
        s.say, s.rx, s.t_rx, s.cnt, s.todo = say, b"", 0, {}, None
        s.esc = [Esc(1, "первый", say)] + ([] if one else [Esc(2, "второй", say)])
        s.obj = {"": s.esc[0]} | ({} if one else {"can": s.esc[1]})

    def link(s): s.rx = b""; s.esc[0].stream = None

    def got(s, b, t):
        if t - s.t_rx > 1: s.rx = b""
        s.t_rx = t; ps, s.rx, bad = unframe(s.rx + b)
        if bad: s.say("мусор на входе, байт:", bad)
        return [(ms, frame(o)) for p in ps for ms, o in s.command(p, t)]

    def command(s, p, t):
        m = s.esc[0]; c, d = p[0], p[1:]; s.cnt["%02X" % c] = s.cnt.get("%02X" % c, 0) + 1
        if c == 0x10:
            to = next((e for e in s.esc[1:] if d and e.v["ftesc_id"] == d[0]), None)
            if not m.alive(t) or len(d) < 2: return []
            if to is None: s.say("по CAN нет контроллера", d[:1].hex()); return []
            return [(ms + 10, o) for ms, o in to.handle(d[1:], t)]
        if not m.alive(t): return []
        if c in (0x01, 0x1E): return [(20, p[:1] + bytes(int(e.v["ftesc_id"]) for e in s.esc if e.alive(t)))]
        if c == 0x1A and len(d) == 3:
            hz = int.from_bytes(d[1:], "big"); m.stream = [1 / min(1000, max(1, hz)), t, t + .8] if d[0] else None; return [(5, p + bytes(4))]
        if c == 0x0F:
            if len(d) != 7: s.say("определение: длина", len(d), "вместо 7"); return []
            cells, can, amps, volts, _ = struct.unpack(">BBhhB", d); who = [e for e in s.esc if e is m or can and e.alive(t)]
            s.say(f"определение мотора: банок {cells}, CAN {can}, ток {amps}, отсечка {volts / 100}"); s.todo = (t + m.ident_sec, who, cells)
            for e in who: e.busy_till = t + m.ident_sec
            return []
        out = m.handle(p, t)
        if s.todo and not m.busy_till:   # остановлено током 0
            for e in s.todo[1]: e.busy_till = 0
            s.todo = None
        return out

    def poll(s, t):
        m, out = s.esc[0], []
        if m.stream and t > m.stream[2]: s.say("поток остановлен: 0,8 с без повтора команды 1A"); m.stream = None
        if m.stream and t >= m.stream[1] and m.alive(t): m.stream[1] = t + m.stream[0]; out.append(frame(m.telemetry(t, True)))
        if s.todo and t >= s.todo[0]:
            _, who, cells = s.todo; s.todo = None; bad = [e.identify(cells) for e in who]; s.say("определение мотора, итог:", bad)
            # Вид текста угадан: известно, что приходит строка и признак удачи
            text = "\n".join(f"ESC ID:{e.home} " + (f"Failed {b}" if b else "Startup:HALL Rm:18.5 Ld:62.0 Lq:74.0 Flux:14.2 Hall Code:1") for e, b in zip(who, bad))
            if m.alive(t): out.append(frame(b"\x0f" + text.encode() + bytes((not any(bad),))))
        return out

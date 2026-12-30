"""FarDriver без железа, новый формат: 55 мест по кругу, 34 части, около 30 кадров в секунду после запроса AA 13.
Адреса из data/fardriver.json. С живым контроллером не сверено.
Записанное живёт в памяти до команды 88 04 на адрес A0: power=0, потом power=1 вернёт сохранённое."""
import json, pathlib, struct
from fractions import Fraction
from ride import Ride, crc16

PARAMS = json.loads((pathlib.Path(__file__).resolve().parent.parent / "data/fardriver.json").read_text("utf-8"))
BASE = [b for r in ((0, 6, 12, 18), (24, 30, 36, 42), (48, 93, 99, 105), (124, 130, 136, 142), (148, 154, 160, 166), (172, 178, 184, 190),
                    (196, 202, 208), (214, 220, 244, 250)) for b in (0xE2, 0xE8, 0xEE) + r]
SERIAL = "RXEMU000000000000001"; STAMP = (26, 12, 30, 12, 0, 0)
LIVE = (0xE2, 0xE3, 0xE5, 0xE8, 0xEA, 0xF0, 0xF1, 0xF2, 0xDB, 0xF4, 0xF5)


def crc(b): return struct.pack("<H", crc16(b, 0x7F3C))


def bits(p):
    """Номера битов параметра в слове, от младшего."""
    b = p["bits"]
    if b == "u16": return list(range(16))
    if "," in b: return [int(x) for x in b.split(",")]
    lo, hi = b.split("-")[0], b.split("-")[-1]; return list(range(int(lo), int(hi) + 1))


def put(words, p, value):
    raw = round(Fraction(str(value)) / Fraction(p["scale"])); a = int(p["addr"], 16); pos = bits(p); w = words[a]; assert -(1 << len(pos) - 1) <= raw < 1 << len(pos), p["key"]
    for n, x in enumerate(pos): w = w & ~(1 << x) | (raw >> n & 1) << x
    words[a] = w


def get(words, p):
    pos = bits(p); w = words[int(p["addr"], 16)]; raw = sum((w >> x & 1) << n for n, x in enumerate(pos))
    if p["scale"].startswith("-") and raw >> len(pos) - 1: raw -= 1 << len(pos)
    return float(raw * Fraction(p["scale"]))


def factory():
    w = [0] * 256
    for p in PARAMS: put(w, p, p["example"])
    text = lambda a, b: w.__setitem__(slice(a, a + len(b) // 2), struct.unpack(f"<{len(b) // 2}H", b))
    text(0x20, b"RX"); text(0x22, bytes(STAMP)); text(0xA1, SERIAL.encode())
    w[0x63], w[0x64] = 120 * 4, 350 * 4            # пределы тока батареи и мотора
    w[0x86] |= ord("H") << 8; w[0x87] = ord("1") | 42 << 8   # прошивка «H142»
    w[0xA0] = 0x88
    return w


class Fardriver(Ride):
    """Переключатели: deny=1 не принимает запись, nosave=1 не сохраняет, hold=1 показывает новое только после сохранения, mute=1 молчит, brake=1 ручка тормоза."""
    SERVICE, WRITE, NOTIFY, PART = 0xFFE0, 0xFFEC, 0xFFEC, 20

    def __init__(s, say=print, one=False):
        super().__init__(); s.say, s.rx, s.cnt = say, b"", {}
        s.flash = factory(); s.ram = list(s.flash); s.can = {int(p["addr"], 16) for p in PARAMS} | {0x22, 0x23, 0x24}
        s.deny = s.nosave = s.hold = s.mute = s.brake = 0; s.power = 1; s.k = 0; s.t_ask = -99; s.t_next = 0; s.obj = {"": s}

    def link(s): s.rx = b""; s.t_ask = -99

    def note(s, k): s.cnt[k] = s.cnt.get(k, 0) + 1

    def got(s, b, t):
        s.rx += b
        while s.rx:
            if s.rx[0] != 0xAA: s.rx = s.rx[1:]; s.note("чужой байт"); continue
            if len(s.rx) < 2: break
            n = (s.rx[1] & 0x3F) + 2 if s.rx[1] >> 6 == 3 else 8
            if len(s.rx) < n: break
            f, s.rx = s.rx[:n], s.rx[n:]
            if not s.power: continue
            if f[1] >> 6 == 3: s.write(f)
            elif f[2] == f[1] ^ 0xFF and f[6] == sum(f[:6]) & 0xFF and f[7] == f[6] ^ 0xFF:
                s.note("запрос %02X" % f[1])
                if f[1] == 0x13: s.t_ask = t
            else: s.note("битый запрос"); s.say("битый запрос", f.hex(" "))
        return []

    def write(s, f):
        if crc(f[:-2]) != f[-2:] or f[2] != f[3] or len(f) < 8 or len(f) % 2: s.say("запись отброшена, битый кадр", f.hex(" ")); return
        a, words = f[2], struct.unpack(f"<{len(f) // 2 - 3}H", f[4:-2])
        if a == 0xA0:
            if f[4:6] != b"\x88\x04": s.say("команда A0", f[4:6].hex(" "), "не поддержана эмулятором"); return
            if s.nosave or s.deny: s.say("сохранение ПРОПУЩЕНО"); return
            n = sum(x != y for x, y in zip(s.ram, s.flash)); old = s.ram[0x22:0x25] == s.flash[0x22:0x25]; s.flash = list(s.ram)
            s.say(f"сохранено в память, изменилось слов {n}", "ДАТА НЕ ОБНОВЛЕНА" if old else ""); return
        for i, w in enumerate(words):
            x = a + i; ok = x in s.can and not s.deny; s.say(f"запись 0x{x:02X}: {s.ram[x] if x < 256 else '-'} -> {w}", "" if ok else "НЕ ПРИНЯТА")
            if ok: s.ram[x] = w

    def off(s): s.ram = list(s.flash); s.t_ask = -99; s.say("питание снято, несохранённое пропало")

    def poll(s, t):
        if t < s.t_next or t - s.t_ask > 5 or s.mute or not s.power: return []
        s.t_next = t + 1 / 30; n = s.now(t); w = list(s.flash if s.hold else s.ram); i = s.k % 55; s.k += 1
        a, b, c = int((n["phase"] / 1.953125) ** 2).to_bytes(3, "big")
        w[0xE2] = 5; w[0xE3] = int(s.fault) | (0x8000 if s.brake else 0); w[0xE5] = int(n["rpm"]) & 0xFFFF; w[0xE8] = int(n["volts"] * 10); w[0xEA] = int(n["amps"] * 4) & 0xFFFF
        w[0xF0], w[0xF1], w[0xF2] = a | b << 8, c | a << 8, b | c << 8; w[0xDB], w[0xF4], w[0xF5] = int(n["tfet"]), int(n["tmot"]), 79 << 8
        f = bytes((0xAA, 0x80 | i)) + struct.pack("<6H", *(w[BASE[i] + k & 255] for k in range(6))); s.note("кадр"); return [f + crc(f)]

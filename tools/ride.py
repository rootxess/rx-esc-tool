"""Общее для обоих эмуляторов: CRC и поездка по кругу (разгон, накат, стоянка), из которой берутся живые числа."""
import math

AMBIENT, CELLS = 26, 20


def crc16(data, c=0xFFFF):
    for x in data:
        c ^= x
        for _ in range(8): c = c >> 1 ^ 0xA001 if c & 1 else c >> 1
    return c


class Ride:
    """Поля с None считаются сами, заданное число их заменяет: rpm=0, amps=40, tfet=95, volts=61."""
    AUTO = ("rpm", "amps", "phase", "volts", "tfet", "tmot", "duty", "throttle")
    MAX_RPM = 5200   # обороты мотора, не ERPM

    def __init__(s):
        for k in s.AUTO: setattr(s, k, None)
        s.fault = 0

    def now(s, t):
        a = (t % 40) / 40 * 2 * math.pi; speed = max(0, math.sin(a)) ; pull = max(0, math.cos(a)) if speed else 0   # 20 с едем, 20 с стоим
        if s.fault: speed = pull = 0
        own = lambda k, v: v if getattr(s, k) is None else getattr(s, k)
        rpm = own("rpm", speed * s.MAX_RPM); duty = own("duty", min(.95, abs(rpm) / s.MAX_RPM * .95)); phase = own("phase", 180 * pull if speed else 0)
        amps = own("amps", phase * duty); warm = 18 * (1 - math.exp(-t / 300)) + 4 * speed
        return dict(rpm=rpm, duty=duty, phase=phase, amps=amps, volts=own("volts", CELLS * 3.99 - amps * .03), tfet=own("tfet", AMBIENT + warm), tmot=own("tmot", AMBIENT + 2 + warm * 1.4), throttle=own("throttle", pull))

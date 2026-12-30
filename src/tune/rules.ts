import type { Param, Settings } from '../protocol/settings.ts';
import { differs } from '../protocol/write.ts';

/** Правила настроек FTESC и FarDriver: группы, названия, показ и разбор чисел, предупреждения, поиск. Экранов здесь нет. */
export type Level = 'stop' | 'risk' | 'note';
export type Warning = { level: Level; text: string };
/** Число, которое вводят в том же окне, но хранят в телефоне: для скорости. */
export type Field = Pick<Param, 'key' | 'name' | 'en' | 'unit' | 'hint' | 'type' | 'group'> & Partial<Param> & { example?: number; hintEn?: string };
export type Look = { en: boolean; terms: boolean };
export type Context = {
  /** Что сейчас в контроллере. */
  now: Settings;
  draft: Settings;
  /** Номер на CAN и остальные номера на той же шине. */
  id: number;
  others: number[];
  /** Настройки остальных, если уже читали. */
  known: Record<number, Settings>;
};

type Group = { key: string; block: 'motor' | 'battery' | 'control'; name: string; en: string; keys: string[] };
const G = (block: Group['block'], key: string, name: string, en: string, ...keys: string[]): Group => ({ key, block, name, en, keys });
export const GROUPS: Group[] = [
  G('motor', 'cur', 'Токи', 'Currents', 'motor_current', 'battery_current'),
  G('motor', 'bat', 'Батарея и отсечка', 'Battery and cut-off', 'battery_cells_series', 'battery_cutoff_voltage_end'),
  G('motor', 'speed', 'Обороты и передачи', 'Speed and gears', 'motor_positive_erpm'),
  G('motor', 'power', 'Мощность', 'Power', 'motor_limitation_positive_power'),
  G('motor', 'heat', 'Нагрев и защита', 'Overtemperature protection', 'limitation_mosfet_cutoff_temp_start', 'limitation_motor_cutoff_temp_start'),
  G('motor', 'temp', 'Датчик температуры', 'Temperature sensor', 'motor_temp_sens_type'),
  G('motor', 'start', 'Запуск и датчик положения', 'Startup and position sensor', 'startup_mode'),
  G('motor', 'brake', 'Удержание и накат', 'Holding and coasting', 'foc_brake_mode'),
  G('motor', 'fwc', 'Ослабление поля', 'Flux weakening', 'motor_fwc_current_max'),
  G('motor', 'pid', 'Регулятор скорости', 'Speed PID', 'motor_speed_pid_accel'),
  G('motor', 'pos', 'Регулятор положения', 'Position PID', 'motor_position_pid_kp'),
  G('motor', 'sound', 'Звук', 'Sound', 'motor_power_on_beeping_hint'),
  G('motor', 'ident', 'Параметры мотора', 'Motor parameters', 'motor_r'),
  G('motor', 'calib', 'Калибровка FOC', 'FOC calibration'),
  G('control', 'input', 'Вход газа', 'Throttle input', 'input_signal_type'),
  G('control', 'adc', 'Ручка газа, ADC', 'Throttle, ADC', 'adc_control_mode'),
  G('control', 'uart', 'Пульт и дисплей, UART', 'Remote and display, UART', 'uart_control_mode'),
  G('control', 'ppm', 'Радиопульт, PPM', 'Radio remote, PPM', 'ppm_control_mode'),
  G('control', 'pas', 'Педали, PAS', 'Pedals, PAS', 'pas_control_mode'),
  G('control', 'can', 'Несколько контроллеров, CAN', 'Multiple controllers, CAN', 'ftesc_id', 'bool_multi_esc_sync_control'),
  G('control', 'aux', 'Питание и свет', 'Power and lights', 'enum_smart_switch'),
  // FarDriver
  G('motor', 'f_cur', 'Токи', 'Currents', 'fd_max_phase', 'fd_max_line'),
  G('motor', 'f_speed', 'Обороты и передачи', 'Speed and gears', 'fd_max_speed'),
  G('motor', 'f_boost', 'Boost', 'Boost', 'fd_boost_phase'),
  G('motor', 'f_curve', 'Тяга по оборотам', 'Drive by RPM', 'fd_ratio19'),
  G('motor', 'f_recurve', 'Торможение по оборотам', 'Braking by RPM', 'fd_nratio19'),
  G('motor', 'f_weak', 'Ослабление поля', 'Flux weakening', 'fd_weak_coeff'),
  G('motor', 'f_ident', 'Параметры мотора', 'Motor parameters', 'fd_pole_pairs'),
  G('motor', 'f_loop', 'Регуляторы тока и скорости', 'Current and speed loops', 'fd_speed_kp', 'fd_speed_ki'),
  G('battery', 'f_bat', 'Батарея', 'Battery', 'fd_rated_voltage', 'fd_capacity'),
  G('battery', 'f_prot', 'Защита и нагрев', 'Protection and heat', 'fd_low_vol', 'fd_motor_temp'),
  G('battery', 'f_save', 'Низкий заряд', 'Low charge', 'fd_mid_cap'),
  G('control', 'f_thr', 'Ручка газа', 'Throttle', 'fd_throttle_low', 'fd_throttle_high'),
  G('control', 'f_brake', 'Тормоз мотором', 'Motor braking', 'fd_eabs'),
  G('control', 'f_park', 'Паркинг', 'Park', 'fd_p_enable'),
  G('control', 'f_feat', 'Круиз, подножка, охрана', 'Cruise, side stand, anti-theft', 'fd_cruise'),
  G('control', 'f_pins', 'Кнопки и контакты', 'Buttons and pins', 'fd_pin_high', 'fd_pin_low'),
  G('control', 'f_dash', 'Колесо и спидометр', 'Wheel and speedometer', 'fd_rim', 'fd_rate_ratio'),
  G('control', 'f_link', 'CAN и приборная панель', 'CAN and dashboard', 'fd_can_baud'),
];
const GROUP = Object.fromEntries(GROUPS.map((g) => [g.key, g]));
/** Группа работает, только когда газ идёт через её вход. */
const INPUT: Record<string, number> = { uart: 1, ppm: 2, adc: 3, pas: 4 };
const LOCKED: Record<string, [string, string]> = {
  ident: ['Эти числа измеряет определение мотора. Руками их не меняют.', 'Motor detection measures these values. They are not edited by hand.'],
  calib: ['Заводская калибровка и результаты определения мотора. Приложение показывает их только для просмотра.', 'Factory calibration and motor detection results. The app shows them for viewing only.'],
};
export const POPULAR = ['motor_current', 'battery_current', 'motor_brake_current', 'battery_regen_current', 'motor_fwc_current_max', 'battery_cutoff_voltage_end', 'fd_max_phase', 'fd_max_line', 'fd_max_speed', 'fd_low_vol', 'fd_rated_voltage', 'fd_motor_temp'];
/** У каждого контроллера своё, на другой не переносим. */
const OWN = ['ftesc_id', 'motor_dir', 'motor_encoder_offset', 'motor_abi_encoder_dir', 'hfpi_voltage_gain', 'hfpi_salient_gain', 'pwm_min_freq', 'pwm_max_freq'];

/** Слова владельцев и VESC, по которым настройку ищут. */
const WORDS: Record<string, string> = {
  motor_current: 'фазный ток фаза мощность тяга phase motor current max', battery_current: 'батарейный линейный ток акб dc battery current max', motor_brake_current: 'тормоз фазный phase motor current max brake', battery_regen_current: 'рекуп реген заряд торможение battery current max regen',
  motor_fwc_current_max: 'ослаб ослабление поля fw flux field weakening', battery_cutoff_voltage_start: 'отсечка разряд battery voltage cutoff start', battery_cutoff_voltage_end: 'отсечка разряд battery voltage cutoff end', battery_cells_series: 'банки серия вольтаж акб',
  startup_mode: 'холл холлы hall датчики самообучение sensor mode sensorless', motor_sensor_port_mode: 'холл холлы hall энкодер', input_signal_type: 'ручка курок газ throttle пульт', signal_deadband: 'холостой ход ручки deadband', enableCruisingControl: 'круиз cruise',
  motor_gear_speed_r: 'реверс назад reverse', motor_negative_erpm: 'реверс назад reverse скорость max erpm reverse', motor_positive_erpm: 'скорость ограничение max erpm', motor_dir: 'реверс вращение', enum_smart_switch: 'сон питание выключение', motor_r: 'самообучение определение motor resistance',
  bool_smart_switch: 'сон питание выключение', battery_cutoff_v: 'отсечка разряд battery voltage cutoff', h_gear_erpm: 'скорость ограничение', m_gear_erpm: 'скорость', l_gear_erpm: 'скорость', r_gear_erpm: 'реверс назад reverse',
  motor_ld: 'motor inductance', motor_lq: 'motor inductance', motor_flux: 'motor flux linkage', limitation_mosfet_cutoff_temp_start: 'mosfet temp cutoff start', limitation_mosfet_cutoff_temp_end: 'mosfet temp cutoff end', limitation_motor_cutoff_temp_start: 'motor temp cutoff start', limitation_motor_cutoff_temp_end: 'motor temp cutoff end',
  fd_max_phase: 'фазный ток фаза тяга phase', fd_max_line: 'батарейный линейный ток акб line', fd_max_speed: 'скорость ограничение erpm', fd_back_speed: 'реверс', fd_back_enable: 'реверс', fd_low_vol: 'разряд lvc',
  fd_eabs: 'рекуперация рекуп реген', fd_stop_back: 'рекуперация рекуп реген', fd_max_back: 'рекуперация рекуп реген', fd_sensor: 'холл холлы hall датчики энкодер', fd_weak_coeff: 'fw flux', fd_push: 'пешком walk',
  fd_side_stand: 'стояночная', fd_curr_theft: 'сигнализация', fd_rim: 'радиус колесо', fd_tyre_width: 'колесо', fd_tyre_ratio: 'колесо',
};
/** Первое должно быть меньше второго. */
const PAIRS = [
  ['battery_cutoff_voltage_end', 'battery_cutoff_voltage_start', 'Полная отсечка должна быть ниже начала', 'The end cut-off must be below the start'],
  ['battery_regen_cutoff_voltage_start', 'battery_regen_cutoff_voltage_end', 'Выключение рекуперации должно быть выше начала', 'Regen end must be above regen start'],
  ['limitation_mosfet_cutoff_temp_start', 'limitation_mosfet_cutoff_temp_end', 'Остановка должна быть выше начала снижения', 'The end temperature must be above the start'],
  ['limitation_motor_cutoff_temp_start', 'limitation_motor_cutoff_temp_end', 'Остановка должна быть выше начала снижения', 'The end temperature must be above the start'],
  ['limitation_battery_voltage_minimum', 'limitation_battery_voltage_maximum', 'Низкое напряжение должно быть ниже высокого', 'The low voltage must be below the high voltage'],
  ['pwm_min_freq', 'pwm_max_freq', 'Наименьшая частота должна быть ниже наибольшей', 'The minimum frequency must be below the maximum'],
  ['adc1_voltage_min', 'adc1_voltage_max', 'Нажатый газ должен давать больше вольт, чем отпущенный', 'Pressed throttle must read more volts than released'],
  ['adc2_voltage_min', 'adc2_voltage_max', 'Нажатый тормоз должен давать больше вольт, чем отпущенный', 'Pressed brake must read more volts than released'],
  ['ppm_pulse_min', 'ppm_pulse_max', 'Наибольший импульс должен быть длиннее наименьшего', 'The maximum pulse must be longer than the minimum'],
  ['fd_throttle_low', 'fd_throttle_high', 'Нажатый газ должен давать больше вольт, чем отпущенный', 'Pressed throttle must read more volts than released'],
  ['fd_high_vol_restore', 'fd_high_vol', 'Включение должно быть ниже защиты', 'The restore voltage must be below the protection'],
  ['fd_low_vol', 'fd_rated_voltage', 'Отсечка должна быть ниже напряжения батареи', 'The cut-off must be below the battery voltage'],
] as const;

const UNITS: Record<string, string> = { А: 'A', В: 'V', Вт: 'W', Гц: 'Hz', К: 'K', '%/К': '%/K', 'ERPM/с': 'ERPM/s', Ом: 'Ohm', мВб: 'mWb', мОм: 'mΩ', мкГн: 'μH', мс: 'ms', нс: 'ns', 'об/мин': 'rpm', с: 's', 'шт.': 'pcs', мм: 'mm', 'А·ч': 'Ah' };
/** Единица уже стоит у числа, в названии Flipsky она лишняя. */
const bare = (en: string) => en.replace(/ ?\((%|%\/K|A|Hz|K|Ohm|S|V|W|mWb|ms|mΩ|ns|s|°|°C|μH|℃)\)$/, '');
/** Имя внутри фразы. Сокращения вроде ERPM остаются как есть. */
export const low = (s: string) => (/^.\p{Lu}/u.test(s) ? s : s[0].toLowerCase() + s.slice(1));
export const clean = (v: number) => Number(v.toPrecision(10));
/** Числа f32 приходят с хвостом: 0,8500000238. */
export const tidy = (s: Settings): Settings => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Number(v.toPrecision(7))]));
export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? few : many;
/** Запятая и точка равны, пробелы между тысячами не мешают. */
export function parse(text: string): number {
  const s = text.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.').replace('−', '-');
  return /^-?\d*\.?\d+$|^-?\d+\.$/.test(s) ? Number(s) : NaN;
}

export function rules(params: Param[], look: () => Look) {
  const by = new Map(params.map((p) => [p.key, p]));
  const twins = new Map<string, number>();
  for (const p of params) twins.set(p.name, (twins.get(p.name) ?? 0) + 1);
  const at = (key: string) => by.get(key)!;
  const tt = (ru: string, en: string) => (look().en ? en : ru);
  const te = (ru: string, en: string) => (look().terms ? en : ru);

  const nf = (v: number, max = 6, min = 0) => {
    const [whole, part = ''] = Math.abs(v).toFixed(max).split('.');
    const tail = part.replace(/0+$/, '').padEnd(min, '0');
    const s = whole.replace(/\B(?=(\d{3})+$)/g, '\u00a0') + (tail && (look().en ? '.' : ',') + tail);
    return v < 0 && Number(v.toFixed(max)) !== 0 ? `−${s}` : s;
  };
  const unit = (u: string) => (look().en ? UNITS[u] ?? u : u);
  /** Проценты FarDriver лежат шагом 100/128. Ровных чисел там нет, поэтому показываем целые, а берём ближайшее. */
  const rough = (p: Field) => !!p.grain && !Number.isInteger(clean(p.grain * 1000));
  /** Торможение и задний ход у Flipsky с минусом, мы показываем величину. */
  const flip = (p: Field) => p.type === 'number' && p.max! <= 0;
  const size = (p: Field, v: number) => (flip(p) ? -v || 0 : v);
  const limits = (p: Field): [number, number] => (flip(p) ? [0, -p.min!] : [p.min!, p.max!]);
  const onOff = (p: Field) => p.type === 'bool' || p.options?.join() === 'Выкл,Вкл';
  const options = (p: Field) => (onOff(p) ? [tt('Выключено', 'Off'), tt('Включено', 'On')] : (look().terms && p.optionsEn) || p.options!);
  const show = (p: Field, v: number) =>
    p.type === 'number' ? nf(size(p, v), rough(p) ? 0 : 6) + (p.unit ? '\u00a0' + unit(p.unit).replace('/', '/\u2060') : '') : options(p)[v] ?? String(v);

  const name = (p: Field) => (p.en ? te(p.name, bare(p.en)) : p.name);
  const group = (key: string) => te(GROUP[key].name, GROUP[key].en);
  /** Группа, если название есть и в другой группе. Иначе пусто. */
  const twin = (p: Field) => ((twins.get(p.name) ?? 0) > 1 ? group(p.group) : '');
  const full = (p: Field) => name(p) + (twin(p) && ` (${INPUT[p.group] ? p.group.toUpperCase() : low(twin(p))})`);
  const locked = (key: string) => {
    const p = at(key);
    if (LOCKED[p?.group]) return tt(...LOCKED[p.group]);
    if (!p?.readonly) return '';
    return key.startsWith('fd_')
      ? tt('Родная программа FarDriver это число только показывает, поэтому и мы его не меняем.', 'The original FarDriver tool only displays this value, so the app does not change it either.')
      : tt('На этой прошивке программа Flipsky это поле только показывает.', 'On this firmware the Flipsky tool only displays this field.');
  };

  function warnings(p: Field, v: number, c: Context): Warning[] {
    const k = p.key;
    const was = c.now[k];
    const out: Warning[] = [];
    const add = (level: Level, ru: string, en: string) => out.push({ level, text: tt(ru, en).replace(/(\d) (?=[А-ЯA-Zа-я°%])/g, '$1\u00a0') });
    const value = (x: string) => (x === k ? v : c.draft[x] ?? c.now[x]);
    if (p.type !== 'number') {
      if (!(v in options(p))) {
        add('stop', 'Такого варианта нет.', 'No such option.');
        return out;
      }
      if (k === 'input_signal_type' && v !== was) {
        if (v === 0) add('risk', 'Газ отключится. Flipsky пишет, что в этом режиме контроллер слушает только USB, поэтому связь по Bluetooth может пропасть.', 'The throttle will stop working. Flipsky says the controller listens only to USB in this mode, so the Bluetooth link may drop.');
        else add('note', 'Газ перейдёт на другой вход. Проверьте его режим до поездки.', 'The throttle will move to another input. Check its mode before riding.');
      }
      if (k === 'uart_control_mode' && v !== was) add('risk', 'Модуль Bluetooth работает через UART. После записи связь может пропасть.', 'The Bluetooth module works over UART. The link may drop after writing.');
      return out;
    }
    const [lo, hi] = limits(p);
    const m = size(p, v);
    if (m < lo || m > hi) {
      const u = p.unit ? ' ' + unit(p.unit) : '';
      add('stop', `Можно от ${nf(lo)} до ${nf(hi)}${u}.`, `Allowed: ${nf(lo)} to ${nf(hi)}${u}.`);
      return out;
    }
    if (p.grain && !rough(p) && Math.abs(m / p.grain - Math.round(m / p.grain)) > 1e-6) {
      const near = [0, 1].map((x) => nf(clean((Math.floor(m / p.grain!) + x) * p.grain!)));
      add('stop', `Контроллер хранит это число с шагом ${nf(p.grain)}. Введите ${near[0]} или ${near[1]}.`, `The controller stores this value in steps of ${nf(p.grain)}. Enter ${near[0]} or ${near[1]}.`);
    }
    for (const [a, b, ru, en] of PAIRS) {
      if ((a === k || b === k) && by.has(a) && by.has(b) && value(a) >= value(b)) {
        const [x, y] = [show(at(a), value(a)), show(at(b), value(b))];
        add('stop', `${ru}. Сейчас ${x} и ${y}.`, `${en}. Now ${x} and ${y}.`);
      }
    }
    if (k === 'ftesc_id' && c.others.includes(v)) add('stop', `Номер ${nf(v)} уже занят другим контроллером на CAN.`, `Another controller on CAN already uses ESC ${nf(v)}.`);
    if (out.length) return out;

    const w = was === undefined ? 0 : size(p, was);
    if (v !== was && w > 0 && m > 0) {
      const r = m / w;
      const times = (x: number) => {
        const n = Math.round(x * 10) / 10;
        return tt(`В ${nf(n)} ${n % 1 || n < 5 ? 'раза' : 'раз'}`, `${nf(n)} times`);
      };
      if (r >= 2) add('risk', `${times(r)} больше, чем сейчас. Проверьте запятую.`, `${times(r)} the current value. Check the decimal point.`);
      else if (r <= 0.5) add('note', `${times(1 / r)} меньше, чем сейчас. Проверьте запятую.`, `${times(1 / r)} lower than now. Check the decimal point.`);
    }
    if (k === 'motor_fwc_current_max' && v > value('motor_current') / 4) {
      const q = nf(value('motor_current') / 4, 1);
      add('risk', `Больше четверти тока мотора (${q} А). Мотор будет сильно греться.`, `Above a quarter of the motor current (${q} A). The motor will run very hot.`);
    }
    if (k === 'motor_current' && value('motor_fwc_current_max') > v / 4 && c.draft.motor_fwc_current_max === undefined) {
      const f = nf(value('motor_fwc_current_max'));
      add('risk', `Ослабление поля ${f} А станет больше четверти тока мотора.`, `Flux weakening of ${f} A will exceed a quarter of the motor current.`);
    }
    if (v === was || !by.has(k)) return out;
    if ((k === 'motor_current' || k === 'fd_max_phase') && v > was) add('note', 'Мотор и контроллер будут греться сильнее. Сверьте с паспортом контроллера.', 'The motor and controller will run hotter. Check the controller rating.');
    if (k === 'fd_max_line' && v > was) add('note', 'Сверьте с платой защиты батареи.', 'Check the battery BMS rating.');
    if (k === 'battery_current' && c.others.length && value('bool_multi_esc_sync_control') === 1) {
      const n = c.others.length + 1;
      const all = c.others.map((id) => c.known[id]?.battery_current);
      if (all.every((x) => x !== undefined)) {
        const sum = nf(all.reduce((a, x) => a + x, v));
        add('note', `Контроллеров ${n}, вместе они возьмут до ${sum} А. Сверьте с платой батареи.`, `${n} controllers together will draw up to ${sum} A. Check the battery BMS rating.`);
      } else add('note', `Контроллеров ${n}, их токи складываются. Сверьте сумму с платой батареи.`, `${n} controllers add up their currents. Check the sum against the battery BMS rating.`);
    }
    if ((k === 'motor_brake_current' || k === 'battery_regen_current') && v !== 0) add('note', 'Питаете от блока питания? Тогда ставьте 0: обратный ток сожжёт блок и контроллер.', 'Running from a bench power supply? Set 0: reverse current will burn the supply and the controller.');
    if (k === 'battery_cells_series') add('note', 'После записи мотор нужно определить заново в программе Flipsky.', 'Run motor detection again in the Flipsky tool after writing.');
    return out;
  }

  /** Сколько строк черновика нельзя записать. */
  const stops = (c: Context) => Object.keys(c.draft).filter((k) => !by.has(k) || locked(k) || warnings(at(k), c.draft[k], c).some((w) => w.level === 'stop'));

  function search(query: string): Param[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/);
    const has = (...t: string[]) => {
      const x = t.join(' ').toLowerCase();
      return words.every((w) => x.includes(w));
    };
    const extra = (p: Param) => WORDS[p.key] ?? '';
    // Оба языка при любом выборе: названия, группы, варианты из списков, слова владельцев и VESC
    const hits = params.filter((p) => has(p.name, p.en, p.key, GROUP[p.group].name, GROUP[p.group].en, extra(p), ...(p.options ?? []), ...(p.optionsEn ?? [])));
    const score = (p: Param) =>
      (POPULAR.includes(p.key) ? 0 : 4) +
      ([p.name, p.en].some((x) => x.toLowerCase().startsWith(q)) ? 0 : has(p.name, p.en) ? 1 : has(extra(p)) ? 2 : 3) +
      (has(p.name, p.en, extra(p)) ? 0 : 8);
    return hits.map((p, i) => ({ p, i, s: score(p) })).sort((a, b) => a.s - b.s || a.i - b.i).map((x) => x.p);
  }

  /** Главные значения группы строкой. */
  function summary(key: string, value: (k: string) => number, many: boolean): string {
    if (INPUT[key] && INPUT[key] !== value('input_signal_type')) return tt('Сейчас не используется', 'Not in use now');
    if (key === 'calib') return tt('Только просмотр', 'View only');
    if (!GROUP[key].keys.every((k) => by.has(k))) {
      // На старых прошивках главных полей группы может не быть
      const p = params.find((q) => q.group === key)!;
      return `${name(p)}: ${low(show(p, value(p.key)))}`;
    }
    const x = GROUP[key].keys.map((k) => show(at(k), value(k)));
    if (key === 'can') {
      const sync = value('bool_multi_esc_sync_control');
      return tt(`${many ? `Номер ${value('ftesc_id')}, общее` : 'Общее'} управление ${sync ? 'включено' : 'выключено'}`, `${many ? `ESC ${value('ftesc_id')}, sync` : 'Sync'} control ${sync ? 'on' : 'off'}`);
    }
    const cells = value('battery_cells_series');
    return ({
      f_cur: tt(`Мотор ${x[0]}, батарея ${x[1]}`, `Motor ${x[0]}, battery ${x[1]}`),
      f_speed: tt(`На высшей передаче ${x[0]}`, `High gear ${x[0]}`),
      f_boost: tt(`Ток мотора ${x[0]}`, `Motor ${x[0]}`),
      f_curve: tt(`Выше 9 000 об/мин остаётся ${x[0]}`, `${x[0]} left above 9\u00a0000 rpm`),
      f_recurve: tt(`Выше 9 000 об/мин остаётся ${x[0]}`, `${x[0]} left above 9\u00a0000 rpm`),
      f_weak: tt(`Ток ${x[0]}`, `Current ${x[0]}`),
      f_ident: tt(`Пар полюсов: ${x[0]}`, `Pole pairs: ${x[0]}`),
      f_loop: tt(`Скорость: KP ${x[0]}, KI ${x[1]}`, `Speed: KP ${x[0]}, KI ${x[1]}`),
      f_bat: `${x[0]}, ${x[1]}`,
      f_prot: tt(`Отсечка ${x[0]}, мотор до ${x[1]}`, `Cut-off ${x[0]}, motor up to ${x[1]}`),
      f_save: tt(`Тяга слабеет с ${x[0]} заряда`, `Limited from ${x[0]} charge`),
      f_thr: tt(`Отпущен ${x[0]}, нажат ${x[1]}`, `Released ${x[0]}, pressed ${x[1]}`),
      f_feat: tt(`Круиз: ${low(x[0])}`, `Cruise: ${low(x[0])}`),
      f_pins: tt(`Передачи на ${x[0]} и ${x[1]}`, `Gears on ${x[0]} and ${x[1]}`),
      f_dash: tt(`Обод ${x[0]}, передача ${x[1]}`, `Rim ${x[0]}, ratio ${x[1]}`),
      f_link: `CAN ${x[0]}`,
      cur: tt(`Мотор ${x[0]}, батарея ${x[1]}`, `Motor ${x[0]}, battery ${x[1]}`),
      bat: tt(`${cells} ${plural(cells, 'банка', 'банки', 'банок')}, отсечка ${x[1]}`, `${cells} cells, cut-off ${x[1]}`),
      heat: tt(`Снижение с ${x[0]} и ${x[1]}`, `Limits from ${x[0]} and ${x[1]}`),
      speed: tt(`Вперёд до ${x[0]}`, `Forward up to ${x[0]}`),
      power: tt(`Разгон до ${x[0]}`, `Drive up to ${x[0]}`),
      fwc: value('motor_fwc_current_max') ? tt(`Ток ${x[0]}`, `Current ${x[0]}`) : tt('Выключено', 'Off'),
      pid: tt(`Ускорение ${x[0]}`, `Acceleration ${x[0]}`),
      pos: `Kp ${x[0]}`,
      sound: tt(`Сигнал при включении: ${low(x[0])}`, `Power-on beep: ${low(x[0])}`),
      ident: tt(`Только просмотр, фаза ${x[0]}`, `View only, phase ${x[0]}`),
      aux: tt(`Автовыключение: ${low(x[0])}`, `Auto power-off: ${low(x[0])}`),
    } as Record<string, string>)[key] ?? x[0];
  }

  /** Строка над группой: закрыта для правки или её вход сейчас не выбран. */
  function groupNote(key: string, value: (k: string) => number): string {
    if (LOCKED[key]) return tt(...LOCKED[key]);
    const input = value('input_signal_type');
    if (!INPUT[key] || INPUT[key] === input) return '';
    const p = at('input_signal_type');
    return tt('Эти настройки сейчас не работают: газ идёт через ', 'These settings are not in use: the throttle comes through ') + (options(p)[input] ?? '').split(',')[0] + '.';
  }

  /**
   * Перенос с другого контроллера или из копии. Прошивки бывают разные: вариант списка ищем по названию Flipsky,
   * число должно попасть в пределы этой прошивки. own: брать и то, что у каждого контроллера своё (копия того же контроллера).
   */
  function carry(sent: Settings, now: Settings, from: (key: string) => Param | undefined, own = false): { values: Settings; skipped: string[] } {
    const values: Settings = {};
    const skipped: string[] = [];
    for (const [k, v] of Object.entries(sent)) {
      const p = by.get(k);
      const src = from(k);
      let x: number | undefined = p && src && p.type === src.type ? v : undefined;
      if (p?.type === 'enum' && x !== undefined) {
        const i = p.optionsEn!.indexOf(src!.optionsEn![v]);
        x = i < 0 ? undefined : i;
      }
      if (p?.type === 'number' && x !== undefined && !(x >= p.min! && x <= p.max!) && x !== p.default) x = undefined;
      if (x === undefined || locked(k) || (!own && OWN.includes(k))) {
        if (x === undefined || x !== now[k]) skipped.push(k);
      } else if (differs({ [k]: x }, now).length) values[k] = x;
    }
    return { values, skipped };
  }

  const groups = GROUPS.filter((g) => params.some((p) => p.group === g.key));
  const blocks = (['motor', 'battery', 'control'] as const).map((key) => ({ key, groups: groups.filter((g) => g.block === key) })).filter((b) => b.groups.length);
  const popular = POPULAR.filter((k) => by.has(k));
  return { params, groups, blocks, popular, has: (k: string) => by.has(k), at, name, full, twin, group, unit, show, options, nf, flip, size, limits, locked, warnings, stops, search, summary, groupNote, carry, own: (k: string) => OWN.includes(k), short: (p: Field) => bare(p.en) };
}
export type Rules = ReturnType<typeof rules>;

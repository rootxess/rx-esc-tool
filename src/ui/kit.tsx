import { Surface } from 'heroui-native/surface';
import { cn } from 'heroui-native/utils';
import type { ReactNode } from 'react';
import { Text as RNText, View, type TextProps } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { C } from './colors';
import set from './icons.json';

export type IconName = keyof typeof set.icons;

/** fade: насколько виден правый край, к левому значок тает. */
export function Icon({ name, size = 24, color = C.fg, fade }: { name: IconName; size?: number; color?: string; fade?: number }) {
  const { d, t } = set.icons[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color} fillRule="evenodd" accessible={false}>
      {fade !== undefined && (
        <Defs>
          <LinearGradient id="tail" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={color} stopOpacity={0} />
            <Stop offset="0.75" stopColor={color} stopOpacity={fade} />
          </LinearGradient>
        </Defs>
      )}
      <Path d={d} transform={t} fill={fade === undefined ? color : 'url(#tail)'} />
    </Svg>
  );
}

/** Без cn средний шрифт и цвет проигрывают стандартным: у классов один вес, решает порядок в стилях. */
export const Text = ({ className, ...p }: TextProps & { className?: string }) => (
  <RNText className={cn('font-normal text-foreground', className)} {...p} />
);

export const Title = ({ children }: { children: ReactNode }) => (
  <Text accessibilityRole="header" className="font-semibold text-[28px] leading-[34px] tracking-[-0.5px]">{children}</Text>
);

export const Label = ({ children }: { children: ReactNode }) => <Text className="font-medium text-sm text-muted px-1 mb-2">{children}</Text>;

/** Карточка со строками. Разделитель между строками, у первой его нет. */
export function Rows({ rows, children }: { rows: { key: string; head: ReactNode; note?: ReactNode; flip?: boolean }[]; children?: ReactNode }) {
  return (
    <Surface className="p-0 rounded-3xl overflow-hidden">
      {rows.map((r, i) => {
        const head = <Text className="font-medium text-base leading-[22px]">{r.head}</Text>;
        const note = r.note != null && <Text className="text-sm text-muted">{r.note}</Text>;
        return (
          <View key={r.key} accessible className={`px-4 py-3 ${i ? 'border-t border-separator' : ''}`}>
            {r.flip ? note : head}
            {r.flip ? head : note}
          </View>
        );
      })}
      {children}
    </Surface>
  );
}

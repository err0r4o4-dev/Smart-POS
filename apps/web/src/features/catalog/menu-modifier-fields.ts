export interface ModifierOption {
  id?: string;
  label: string;
  extra_price: string;
  saleable: boolean;
}
export interface ModifierGroup {
  id?: string;
  label: string;
  min_choices: number;
  max_choices: number;
  options: ModifierOption[];
}
export function validModifierGroups(groups: ModifierGroup[]) {
  return groups.every(
    (group) =>
      group.label.trim() &&
      group.options.length > 0 &&
      group.min_choices >= 0 &&
      group.max_choices >= group.min_choices &&
      group.min_choices <=
        group.options.filter((option) => option.saleable).length &&
      group.options.every(
        (option) =>
          option.label.trim() &&
          /^\d{1,16}(?:\.\d{1,2})?$/.test(option.extra_price),
      ),
  );
}

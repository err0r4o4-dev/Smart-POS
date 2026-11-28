package storefront

import (
	"fmt"
	"smartpos/api/internal/modules/pos"
	"smartpos/api/internal/modules/pricing"
)

type orderItemSnapshot struct {
	Line
	modifierTotal  string
	configurations []Line
}

func makeOrderItemSnapshots(lines []Line) ([]orderItemSnapshot, error) {
	rows := make([]orderItemSnapshot, 0, len(lines))
	type aggregate struct {
		row        int
		configured bool
	}
	indexes := make(map[string]aggregate, len(lines))
	for _, line := range lines {
		if group, ok := indexes[line.VariantID]; ok {
			row := &rows[group.row]
			row.configurations = append(row.configurations, line)
			group.configured = group.configured || len(line.SelectedOptions) > 0
			indexes[line.VariantID] = group
			continue
		}
		indexes[line.VariantID] = aggregate{len(rows), len(line.SelectedOptions) > 0}
		rows = append(rows, orderItemSnapshot{Line: line, modifierTotal: "0.00", configurations: []Line{line}})
	}
	for i := range rows {
		row := &rows[i]
		if !indexes[row.VariantID].configured {
			if len(row.configurations) != 1 {
				return nil, ErrInput
			}
			row.configurations = []Line{}
			continue
		}
		var qty, total int64
		for _, line := range row.configurations {
			amount, err := pricing.Decimal(line.Quantity, 3)
			if err != nil || amount <= 0 || amount%1000 != 0 || amount > pricing.Maximum-qty {
				return nil, ErrInput
			}
			minor, err := pricing.Decimal(line.LineTotal, 2)
			if err != nil || minor > pricing.Maximum-total || line.baseUnitPrice != row.baseUnitPrice {
				return nil, ErrInput
			}
			qty += amount
			total += minor
		}
		row.Quantity = fmt.Sprintf("%d.%03d", qty/1000, qty%1000)
		row.UnitPrice = row.baseUnitPrice
		base, err := pos.EstimateOnlineLine(row.UnitPrice, row.Quantity, "COUNT")
		if err != nil || base > total {
			return nil, ErrInput
		}
		row.LineTotal, row.modifierTotal = money(total), money(total-base)
	}
	return rows, nil
}

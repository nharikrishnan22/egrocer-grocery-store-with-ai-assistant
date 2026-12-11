// Product names, units and prices
export const products = [
  {"id": "carrots", "image": "carrots.jpg", "name": "Carrots", "units": "1kg", "pricePence": 99},
  {"id": "bananas", "image": "bananas.jpg", "name": "Bananas", "units": "500g", "pricePence": 129},
  {"id": "coconut", "image": "coconut.jpg", "name": "Coconut", "units": "1", "pricePence": 299},
  {"id": "apples", "image": "apples.jpg", "name": "Apples", "units": "1kg", "pricePence": 149},
  {"id": "cherries", "image": "cherries.jpg", "name": "Cherries", "units": "500g", "pricePence": 199},
  {"id": "tomatoes", "image": "tomatoes.jpg", "name": "Tomatoes", "units": "500g", "pricePence": 199},
  {"id": "potatoes", "image": "potatoes.jpg", "name": "Potatoes", "units": "1kg", "pricePence": 99},
  {"id": "beans", "image": "beans.jpg", "name": "Beans", "units": "1kg", "pricePence": 129}
];

export function calculateTotals(lines) {
  return lines.reduce((totals, line) => ({
    count: totals.count + line.quantity,
    totalPence: totals.totalPence + line.subtotalPence
  }), { count: 0, totalPence: 0 });
}

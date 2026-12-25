/**
 * Which small picture stands next to a dish. The catalogue has no category, so this list was made by hand for its
 * 47 dish names, and a test checks that none is missing. A name that isn't here gets no picture, never a guess.
 */
const DISHES = {
  bowl: [
    "Hyderabadi Chicken Biryani", "Veg Dum Biryani", "Egg Biryani", "Paneer Biryani", "Mutton Biryani", "Lemon Rice", "Jeera Rice",
    "Schezwan Fried Rice", "Egg Fried Rice", "Millet Khichdi", "Veg Hakka Noodles", "Grilled Chicken Bowl",
  ],
  bun: ["Pav Bhaji", "Vada Pav", "Dabeli"],
  chaat: ["Bhel Puri", "Pani Puri", "Sprouts Chaat"],
  pan: [
    "Crab Masala", "Prawn Curry", "Fish Fry", "Chettinad Chicken", "Butter Chicken", "Rogan Josh", "Dal Makhani",
    "Paneer Butter Masala", "Kadai Paneer", "Chilli Paneer", "Veg Manchurian", "Kung Pao Chicken",
  ],
  roll: ["Masala Dosa", "Mysore Masala Dosa", "Chicken Kathi Roll"],
  roti: ["Aloo Paratha", "Chole Bhature"],
  salad: ["Quinoa Salad", "Paneer Tikka Salad"],
  sweet: ["Gulab Jamun", "Rasmalai", "Fruit Custard", "Chocolate Brownie", "Peanut Chikki"],
  thali: ["Veg Thali"],
  tiffin: ["Idli Sambar", "Medu Vada", "Rava Upma"],
};
export type DishKind = keyof typeof DISHES;

const KIND_OF = new Map(Object.entries(DISHES).flatMap(([kind, names]) => names.map((name) => [name, kind as DishKind])));

/** "Masala Dosa (Large)" counts as "Masala Dosa": the part in brackets is only the size or the style. */
export const dishKind = (name: string): DishKind | undefined => KIND_OF.get(name.replace(/ \(.*$/, ""));

export const ratingChoices=[
  {value:0,label:"Any rating"},
  {value:3,label:"3 stars and up"},
  {value:4,label:"4 stars and up"},
  {value:5,label:"5 stars"},
] as const;

export function minimumRatingParam(value:number):string{
  return Number.isInteger(value)&&value>=1&&value<=5?"&min_rating="+value:"";
}

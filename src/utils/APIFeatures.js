class APIFeatures {
  constructor(query, queryString) {
    this.query = query;
    this.queryString = queryString;
  }

  // FILTER
  filter() {
    const queryObject = { ...this.queryString };

    const excludedFields = [
      "page",
      "sort",
      "limit",
      "fields",
      "search",
    ];

    excludedFields.forEach((field) => {
      delete queryObject[field];
    });

    // Convert MongoDB operators into valid query operators.
    let queryString = JSON.stringify(queryObject);

    queryString = queryString.replace(
      /\b(gte|gt|lte|lt|ne|in|nin)\b/g,
      (match) => `$${match}`
    );

    this.query = this.query.find(JSON.parse(queryString));

    return this;
  }

  // SEARCH
  search(searchFields = []) {
    const searchValue = this.queryString.search;

    if (!searchValue || searchFields.length === 0) {
      return this;
    }

    // Escape special regex characters.
    const escapedSearch = String(searchValue).replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );

    const searchConditions = searchFields.map((field) => ({
      [field]: {
        $regex: escapedSearch,
        $options: "i",
      },
    }));

    this.query = this.query.find({
      $or: searchConditions,
    });

    return this;
  }

  // SORT
  sort() {
    if (this.queryString.sort) {
      const sortBy = this.queryString.sort
        .split(",")
        .join(" ");

      this.query = this.query.sort(sortBy);
    } else {
      this.query = this.query.sort("-createdAt");
    }

    return this;
  }

  // FIELD LIMITING
  limitFields() {
    if (this.queryString.fields) {
      const fields = this.queryString.fields
        .split(",")
        .join(" ");

      this.query = this.query.select(fields);
    } else {
      this.query = this.query.select("-__v");
    }

    return this;
  }

  // PAGINATION
  paginate() {
    const page = Math.max(
      1,
      Number.parseInt(this.queryString.page, 10) || 1
    );

    const limit = Math.min(
      100,
      Math.max(
        1,
        Number.parseInt(this.queryString.limit, 10) || 10
      )
    );

    const skip = (page - 1) * limit;

    this.query = this.query.skip(skip).limit(limit);

    return this;
  }
}

module.exports = APIFeatures;

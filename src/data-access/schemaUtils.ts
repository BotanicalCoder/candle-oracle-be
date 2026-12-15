import {
  type DataType,
  type QueryInterface,
} from 'sequelize';

type ColumnDefinition = {
  type: DataType;
  allowNull: boolean;
  defaultValue?: unknown;
};

export async function addColumnIfMissing(
  queryInterface: QueryInterface,
  tableName: string,
  table: Record<string, unknown>,
  columnName: string,
  definition: ColumnDefinition,
): Promise<void> {
  if (Object.prototype.hasOwnProperty.call(table, columnName)) {
    return;
  }

  await queryInterface.addColumn(tableName, columnName, definition);
}

export async function addIndexIfMissing(
  queryInterface: QueryInterface,
  tableName: string,
  index: {
    name: string;
    fields: string[];
    unique?: boolean;
  },
): Promise<void> {
  const existingIndexes = (await queryInterface.showIndex(tableName)) as Array<{
    name?: string;
  }>;

  if (existingIndexes.some((existingIndex) => existingIndex.name === index.name)) {
    return;
  }

  const options: {
    name: string;
    unique?: boolean;
  } = { name: index.name };

  if (typeof index.unique === 'boolean') {
    options.unique = index.unique;
  }

  await queryInterface.addIndex(tableName, index.fields, options);
}

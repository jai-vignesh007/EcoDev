import { QueryCommand, QueryCommandInput, ScanCommand, ScanCommandInput } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./clients";

type Item = Record<string, any>;

/** Run a Query to completion, following LastEvaluatedKey. */
export async function queryAll(input: QueryCommandInput): Promise<Item[]> {
  const items: Item[] = [];
  let ExclusiveStartKey: Item | undefined;
  do {
    const page = await ddb.send(new QueryCommand({ ...input, ExclusiveStartKey }));
    items.push(...(page.Items ?? []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

/** Run a Scan to completion, following LastEvaluatedKey. */
export async function scanAll(input: ScanCommandInput): Promise<Item[]> {
  const items: Item[] = [];
  let ExclusiveStartKey: Item | undefined;
  do {
    const page = await ddb.send(new ScanCommand({ ...input, ExclusiveStartKey }));
    items.push(...(page.Items ?? []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

/** All items whose partition key `repoFullName` starts with "<owner>/". */
export const scanOwnerItems = (table: string, owner: string) =>
  scanAll({
    TableName: table,
    FilterExpression: "begins_with(repoFullName, :prefix)",
    ExpressionAttributeValues: { ":prefix": `${owner}/` },
  });

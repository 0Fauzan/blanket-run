
import json
import os
import time
import uuid
import logging

from decimal import Decimal
import boto3
from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

logger = logging.getLogger()
logger.setLevel(logging.INFO)

table = boto3.resource("dynamodb").Table(os.environ["TABLE"])


def _num(value):
    if isinstance(value, Decimal):
        return int(value) if value == int(value) else float(value)
    raise TypeError


def resp(code, body):
    return {
        "statusCode": code,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, default=_num)
    }


def list_items(kind):
    items = []
    params = {
        "FilterExpression": Attr("type").eq(kind)
    }

    while True:
        result = table.scan(**params)
        items.extend(result.get("Items", []))

        if "LastEvaluatedKey" not in result:
            break

        params["ExclusiveStartKey"] = result["LastEvaluatedKey"]

    return sorted(
        items,
        key=lambda item: item["createdAt"],
        reverse=True
    )


def create(kind, body):
    place = body.get("point") or body.get("shelter")

    if not place:
        raise KeyError("point or shelter")

    if not body.get("item"):
        raise KeyError("item")

    if "qty" not in body:
        raise KeyError("qty")

    qty = int(body["qty"])

    if qty <= 0:
        raise ValueError("Quantity must be greater than zero")

    item = {
        "id": str(uuid.uuid4()),
        "type": kind,
        "createdAt": int(time.time()),
        "place": place,
        "item": body["item"],
        "qty": qty
    }

    if kind == "BUNDLE":
        item["status"] = "OPEN"

    table.put_item(Item=item)

    return item


def claim(bundle_id, body):
    try:
        result = table.update_item(
            Key={"id": bundle_id},
            UpdateExpression=(
                "SET #s = :c, claimedBy = :v, claimedAt = :t"
            ),
            ConditionExpression=(
                "attribute_exists(id) AND #s = :o"
            ),
            ExpressionAttributeNames={
                "#s": "status"
            },
            ExpressionAttributeValues={
                ":c": "CLAIMED",
                ":o": "OPEN",
                ":v": body["volunteer"],
                ":t": int(time.time())
            },
            ReturnValues="ALL_NEW"
        )

        return resp(200, result["Attributes"])

    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return resp(409, {
                "error": "Already claimed by someone else"
            })
        raise


def deliver(bundle_id, body):
    try:
        result = table.update_item(
            Key={"id": bundle_id},
            UpdateExpression="SET #s = :d",
            ConditionExpression="#s = :c AND claimedBy = :v",
            ExpressionAttributeNames={
                "#s": "status"
            },
            ExpressionAttributeValues={
                ":d": "DELIVERED",
                ":c": "CLAIMED",
                ":v": body["volunteer"]
            },
            ReturnValues="ALL_NEW"
        )

        return resp(200, result["Attributes"])

    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return resp(409, {
                "error": "Only the volunteer who claimed it can mark it delivered"
            })
        raise


def handler(event, context):
    try:
        method = event["requestContext"]["http"]["method"]
        path = event.get("rawPath", "/")

        parts = [part for part in path.split("/") if part]

        try:
            body = json.loads(event.get("body") or "{}")
        except json.JSONDecodeError:
            return resp(400, {"error": "Invalid JSON body"})

        if parts == ["bundles"] and method == "GET":
            return resp(200, list_items("BUNDLE"))

        if parts == ["bundles"] and method == "POST":
            return resp(201, create("BUNDLE", body))

        if parts == ["requests"] and method == "GET":
            return resp(200, list_items("REQUEST"))

        if parts == ["requests"] and method == "POST":
            return resp(201, create("REQUEST", body))

        if len(parts) == 3 and parts[0] == "bundles" and method == "POST":
            if parts[2] == "claim":
                return claim(parts[1], body)

            if parts[2] == "deliver":
                return deliver(parts[1], body)

        return resp(404, {"error": "Route not found"})

    except KeyError as error:
        return resp(400, {"error": f"Missing field: {error}"})

    except ValueError as error:
        return resp(400, {"error": str(error)})

    except Exception:
        logger.exception("Unexpected backend error")
        return resp(500, {"error": "Internal server error"})

import json, os, time, uuid
from decimal import Decimal
import boto3
from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

table = boto3.resource("dynamodb").Table(os.environ["TABLE"])

CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
}

def _num(o):
    if isinstance(o, Decimal):
        return int(o) if o == int(o) else float(o)
    raise TypeError

def resp(code, body):
    return {"statusCode": code,
            "headers": {"Content-Type": "application/json", **CORS},
            "body": json.dumps(body, default=_num)}

def list_items(kind):
    items = table.scan(FilterExpression=Attr("type").eq(kind))["Items"]
    return sorted(items, key=lambda i: i["createdAt"], reverse=True)

def create(kind, b):
    place = b.get("point") or b.get("shelter")
    item = {"id": str(uuid.uuid4()), "type": kind,
            "createdAt": int(time.time()),
            "place": place, "item": b["item"], "qty": int(b["qty"])}
    if kind == "BUNDLE":
        item["status"] = "OPEN"
    table.put_item(Item=item)
    return item

def claim(bid, b):
    try:
        r = table.update_item(
            Key={"id": bid},
            UpdateExpression="SET #s = :c, claimedBy = :v, claimedAt = :t",
            ConditionExpression="attribute_exists(id) AND #s = :o",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={":c": "CLAIMED", ":o": "OPEN",
                                       ":v": b["volunteer"], ":t": int(time.time())},
            ReturnValues="ALL_NEW")
        return resp(200, r["Attributes"])
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return resp(409, {"error": "Already claimed by someone else"})
        raise

def deliver(bid, b):
    try:
        r = table.update_item(
            Key={"id": bid},
            UpdateExpression="SET #s = :d",
            ConditionExpression="#s = :c AND claimedBy = :v",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={":d": "DELIVERED", ":c": "CLAIMED", ":v": b["volunteer"]},
            ReturnValues="ALL_NEW")
        return resp(200, r["Attributes"])
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return resp(409, {"error": "Only the volunteer who claimed it can mark it delivered"})
        raise

def handler(event, ctx):
    m = event["requestContext"]["http"]["method"]
    if m == "OPTIONS":
        return {"statusCode": 204, "headers": CORS, "body": ""}

    parts = [p for p in event["rawPath"].split("/") if p]
    try:
        body = json.loads(event.get("body") or "{}")
    except ValueError:
        return resp(400, {"error": "invalid JSON"})

    try:
        if parts == ["bundles"] and m == "GET":
            return resp(200, list_items("BUNDLE"))
        if parts == ["bundles"] and m == "POST":
            return resp(201, create("BUNDLE", body))
        if parts == ["requests"] and m == "GET":
            return resp(200, list_items("REQUEST"))
        if parts == ["requests"] and m == "POST":
            return resp(201, create("REQUEST", body))
        if len(parts) == 3 and parts[0] == "bundles" and m == "POST":
            if parts[2] == "claim":
                return claim(parts[1], body)
            if parts[2] == "deliver":
                return deliver(parts[1], body)
        return resp(404, {"error": "not found"})
    except (KeyError, ValueError) as e:
        return resp(400, {"error": f"bad request: {e}"})
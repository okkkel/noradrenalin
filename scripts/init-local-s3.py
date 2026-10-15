#!/usr/bin/env python3

import os
import sys
import time


try:
    import boto3
except ModuleNotFoundError:
    project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    venv_python = os.path.join(project_root, ".data", "moto", "venv", "bin", "python")
    venv_dir = os.path.dirname(os.path.dirname(venv_python))
    if os.path.exists(venv_python) and os.path.realpath(sys.prefix) != os.path.realpath(venv_dir):
        os.execv(venv_python, [venv_python, __file__, *sys.argv[1:]])
    raise


endpoint_url = os.environ.get("R2_ENDPOINT_URL", "http://127.0.0.1:9200")
bucket_name = os.environ.get("R2_BUCKET_NAME", "swipe-videos")

client = boto3.client(
    "s3",
    endpoint_url=endpoint_url,
    aws_access_key_id=os.environ.get("R2_ACCESS_KEY_ID", "swipe-local"),
    aws_secret_access_key=os.environ.get(
        "R2_SECRET_ACCESS_KEY", "swipe-local-secret-please-change"
    ),
    region_name=os.environ.get("AWS_DEFAULT_REGION", "us-east-1"),
)

last_error = None
for attempt in range(1, 11):
    try:
        existing_buckets = {
            bucket["Name"] for bucket in client.list_buckets().get("Buckets", [])
        }
        if bucket_name not in existing_buckets:
            client.create_bucket(Bucket=bucket_name)
        client.head_bucket(Bucket=bucket_name)
        print(f"Local S3 bucket ready: {bucket_name} ({endpoint_url})")
        break
    except Exception as error:
        last_error = error
        if attempt == 10:
            raise RuntimeError(
                f"Could not initialize bucket '{bucket_name}' at {endpoint_url}: {error}"
            ) from error
        time.sleep(1)
else:
    raise RuntimeError(
        f"Could not initialize bucket '{bucket_name}' at {endpoint_url}: {last_error}"
    )

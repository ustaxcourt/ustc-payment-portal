mock_provider "aws" {}

run "creates_expected_payment_functions" {
  command = plan

  variables {
    lambda_execution_role_arn = "arn:aws:iam::123456789012:role/lambda-exec"
    subnet_ids                = ["subnet-111111", "subnet-222222"]
    security_group_ids        = ["sg-111111"]
    artifact_bucket           = "ustc-payment-portal-build-artifacts"

    artifact_s3_keys = {
      initPayment     = "artifacts/dev/initPayment.zip"
      processPayment  = "artifacts/dev/processPayment.zip"
      getDetails      = "artifacts/dev/getDetails.zip"
      testCert        = "artifacts/dev/testCert.zip"
      migrationRunner = "artifacts/dev/migrationRunner.zip"
    }

    source_code_hashes = {
      initPayment     = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      processPayment  = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      getDetails      = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      testCert        = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      migrationRunner = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
    }

    environment_variables_by_function = {
      initPayment     = { APP_ENV = "dev" }
      processPayment  = { APP_ENV = "dev" }
      getDetails      = { APP_ENV = "dev" }
      testCert        = { APP_ENV = "dev" }
      migrationRunner = { APP_ENV = "dev" }
    }
  }

  assert {
    condition     = output.init_payment_function_name == "ustc-payment-processor-initPayment"
    error_message = "initPayment function name should use the default function_name_prefix"
  }

  assert {
    condition     = aws_lambda_function.functions["initPayment"].runtime == "nodejs24.x"
    error_message = "lambda functions should default to the nodejs24.x runtime"
  }

  assert {
    condition     = aws_lambda_function.functions["initPayment"].timeout == var.payment_lambda_timeout
    error_message = "payment-flow lambdas should use shared payment_lambda_timeout"
  }

  assert {
    condition     = aws_cloudwatch_log_group.lambda_logs["initPayment"].retention_in_days == var.log_retention_days
    error_message = "lambda log group retention should use log_retention_days"
  }

  # migrationRunner is the only function that configures ephemeral storage, so it
  # is the sole exerciser of the dynamic "ephemeral_storage" block.
  assert {
    condition     = aws_lambda_function.functions["migrationRunner"].ephemeral_storage[0].size == 5120
    error_message = "migrationRunner should get 5120 MB ephemeral storage (needed to unpack/run migrations)"
  }

  assert {
    condition     = aws_lambda_function.functions["migrationRunner"].timeout == 120
    error_message = "migrationRunner should use its own 120s timeout, not the payment timeout or the provider default"
  }

  # Functions without an ephemeral_storage setting must not emit the block at all (AWS defaults them to 512 MB).
  assert {
    condition     = length(aws_lambda_function.functions["testCert"].ephemeral_storage) == 0
    error_message = "functions without an ephemeral_storage config should not declare the block"
  }

  # No lambda_memory_sizes was passed, so every function should fall back to the 128 MB default.
  assert {
    condition     = aws_lambda_function.functions["initPayment"].memory_size == 128
    error_message = "functions without a lambda_memory_sizes override should default to 128 MB"
  }

  assert {
    condition     = aws_lambda_function.functions["migrationRunner"].memory_size == 128
    error_message = "migrationRunner should also default to 128 MB when lambda_memory_sizes is not set"
  }

  # All functions run on x86_64 for now — arm64 regressed badly for some
  # functions in power tuning (root cause unconfirmed). Hardcoded in main.tf,
  # not exposed as a variable, so guard against an accidental drift to arm64.
  assert {
    condition     = aws_lambda_function.functions["initPayment"].architectures[0] == "x86_64"
    error_message = "lambda functions should run on x86_64"
  }

  assert {
    condition     = aws_lambda_function.functions["migrationRunner"].architectures[0] == "x86_64"
    error_message = "migrationRunner should also run on x86_64"
  }
}

run "supports_custom_memory_sizes" {
  command = plan

  variables {
    lambda_execution_role_arn = "arn:aws:iam::123456789012:role/lambda-exec"
    subnet_ids                = ["subnet-111111", "subnet-222222"]
    security_group_ids        = ["sg-111111"]
    artifact_bucket           = "ustc-payment-portal-build-artifacts"

    # outputs.tf unconditionally indexes processPayment/getDetails/testCert, so
    # they must be present in every fixture even when this test isn't asserting on them.
    artifact_s3_keys = {
      initPayment       = "artifacts/dev/initPayment.zip"
      processPayment    = "artifacts/dev/processPayment.zip"
      getDetails        = "artifacts/dev/getDetails.zip"
      testCert          = "artifacts/dev/testCert.zip"
      getTransactionLog = "artifacts/dev/getTransactionLog.zip"
      migrationRunner   = "artifacts/dev/migrationRunner.zip"
    }

    source_code_hashes = {
      initPayment       = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      processPayment    = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      getDetails        = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      testCert          = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      getTransactionLog = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      migrationRunner   = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
    }

    environment_variables_by_function = {
      initPayment       = { APP_ENV = "dev" }
      processPayment    = { APP_ENV = "dev" }
      getDetails        = { APP_ENV = "dev" }
      testCert          = { APP_ENV = "dev" }
      getTransactionLog = { APP_ENV = "dev" }
      migrationRunner   = { APP_ENV = "dev" }
    }

    # Mirrors the environments' lambda_memory_sizes: initPayment 512, processPayment,
    # getTransactionLog and migrationRunner 256. getDetails/testCert are left unset to also exercise
    # the "falls back to 128 default while other functions are overridden" path.
    lambda_memory_sizes = {
      initPayment       = 512
      processPayment    = 256
      getTransactionLog = 256
      migrationRunner   = 256
    }
  }

  assert {
    condition     = aws_lambda_function.functions["initPayment"].memory_size == 512
    error_message = "initPayment should use its explicit lambda_memory_sizes override"
  }

  assert {
    condition     = aws_lambda_function.functions["processPayment"].memory_size == 256
    error_message = "processPayment should use its explicit lambda_memory_sizes override"
  }

  assert {
    condition     = aws_lambda_function.functions["getDetails"].memory_size == 128
    error_message = "getDetails should fall back to the 128 MB default when omitted from lambda_memory_sizes, even while other functions are overridden"
  }

  assert {
    condition     = aws_lambda_function.functions["getTransactionLog"].memory_size == 256
    error_message = "getTransactionLog should use its fixed 256 MB override"
  }

  assert {
    condition     = aws_lambda_function.functions["migrationRunner"].memory_size == 256
    error_message = "migrationRunner should use its fixed 256 MB override"
  }
}

run "rejects_invalid_memory_size" {
  command = plan

  variables {
    lambda_execution_role_arn = "arn:aws:iam::123456789012:role/lambda-exec"
    subnet_ids                = ["subnet-111111", "subnet-222222"]
    security_group_ids        = ["sg-111111"]
    artifact_bucket           = "ustc-payment-portal-build-artifacts"

    artifact_s3_keys = {
      initPayment = "artifacts/dev/initPayment.zip"
    }

    source_code_hashes = {
      initPayment = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
    }

    environment_variables_by_function = {
      initPayment = { APP_ENV = "dev" }
    }

    # Below AWS Lambda's 128 MB floor.
    lambda_memory_sizes = {
      initPayment = 64
    }
  }

  expect_failures = [var.lambda_memory_sizes]
}

run "supports_custom_prefix_and_runtime" {
  command = plan

  # runtime is deliberately not the default, so the assert proves the override is applied.
  variables {
    function_name_prefix      = "ustc-custom"
    runtime                   = "nodejs24.x"
    lambda_execution_role_arn = "arn:aws:iam::123456789012:role/lambda-exec"
    subnet_ids                = ["subnet-111111", "subnet-222222"]
    security_group_ids        = ["sg-111111"]
    artifact_bucket           = "ustc-payment-portal-build-artifacts"

    artifact_s3_keys = {
      initPayment    = "artifacts/dev/initPayment.zip"
      processPayment = "artifacts/dev/processPayment.zip"
      getDetails     = "artifacts/dev/getDetails.zip"
      testCert       = "artifacts/dev/testCert.zip"
    }

    source_code_hashes = {
      initPayment    = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      processPayment = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      getDetails     = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      testCert       = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
    }

    environment_variables_by_function = {
      initPayment    = { APP_ENV = "dev" }
      processPayment = { APP_ENV = "dev" }
      getDetails     = { APP_ENV = "dev" }
      testCert       = { APP_ENV = "dev" }
    }
  }

  assert {
    condition     = output.process_payment_function_name == "ustc-custom-processPayment"
    error_message = "processPayment function should respect function_name_prefix override"
  }

  assert {
    condition     = aws_lambda_function.functions["processPayment"].runtime == "nodejs24.x"
    error_message = "runtime should match configured override"
  }
}

# A promoted build that predates a function yields an empty key. Failing here, at plan,
# is what stops a partial apply from rewriting the functions that DO have artifacts.
run "rejects_an_empty_artifact_key" {
  command         = plan
  expect_failures = [aws_lambda_function.functions]

  variables {
    lambda_execution_role_arn = "arn:aws:iam::123456789012:role/lambda-exec"
    subnet_ids                = ["subnet-111111"]
    security_group_ids        = ["sg-111111"]
    artifact_bucket           = "ustc-payment-portal-build-artifacts"

    artifact_s3_keys = {
      initPayment = "artifacts/dev/initPayment.zip"
      testCert    = ""
    }
    source_code_hashes = {
      initPayment = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
      testCert    = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
    }
    environment_variables_by_function = {
      initPayment = { APP_ENV = "dev" }
      testCert    = { APP_ENV = "dev" }
    }
  }
}

run "rejects_an_empty_source_code_hash" {
  command         = plan
  expect_failures = [aws_lambda_function.functions]

  variables {
    lambda_execution_role_arn = "arn:aws:iam::123456789012:role/lambda-exec"
    subnet_ids                = ["subnet-111111"]
    security_group_ids        = ["sg-111111"]
    artifact_bucket           = "ustc-payment-portal-build-artifacts"

    artifact_s3_keys = {
      initPayment = "artifacts/dev/initPayment.zip"
    }
    source_code_hashes = {
      initPayment = ""
    }
    environment_variables_by_function = {
      initPayment = { APP_ENV = "dev" }
    }
  }
}

# plan-only mode supplies the sentinel bucket and no artifacts; it must still plan.
run "plan_only_mode_skips_the_artifact_guards" {
  command = plan

  variables {
    lambda_execution_role_arn = "arn:aws:iam::123456789012:role/lambda-exec"
    subnet_ids                = ["subnet-111111"]
    security_group_ids        = ["sg-111111"]
    artifact_bucket           = "plan-only-no-artifact"

    artifact_s3_keys = {
      initPayment     = ""
      processPayment  = ""
      getDetails      = ""
      testCert        = ""
      migrationRunner = ""
    }
    source_code_hashes = {
      initPayment     = ""
      processPayment  = ""
      getDetails      = ""
      testCert        = ""
      migrationRunner = ""
    }
    environment_variables_by_function = {
      initPayment     = { APP_ENV = "dev" }
      processPayment  = { APP_ENV = "dev" }
      getDetails      = { APP_ENV = "dev" }
      testCert        = { APP_ENV = "dev" }
      migrationRunner = { APP_ENV = "dev" }
    }
  }

  assert {
    condition     = aws_lambda_function.functions["initPayment"].s3_bucket == "plan-only-no-artifact"
    error_message = "plan-only mode should plan without real artifacts"
  }
}

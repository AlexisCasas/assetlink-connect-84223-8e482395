bash <<'ROMAX'
# Creates the ROMAX cost and health alerts from AWS CloudShell: a monthly budget that counts cost BEFORE
# credits, and an e-mail alarm when the worker instance fails its status checks or stops reporting.
# Safe to run again.
set -euo pipefail
export AWS_PAGER="" AWS_DEFAULT_REGION=us-east-2
read -rp "Email that receives the alerts: " MAIL </dev/tty
[[ $MAIL =~ ^[^[:space:]@\"]+@[^[:space:]@\"]+\.[A-Za-z]+$ ]] || { echo "That is not an e-mail address."; exit 1; }

id=$(aws ec2 describe-instances --filters Name=tag:Name,Values=romax-workers Name=instance-state-name,Values=running \
  --query 'Reservations[].Instances[].InstanceId' --output text)
[ "$(wc -w <<<"$id")" = 1 ] || { echo "Expected exactly one running romax-workers instance."; exit 1; }

topic=$(aws sns create-topic --name romax-alerts --query TopicArn --output text)
aws sns subscribe --topic-arn "$topic" --protocol email --notification-endpoint "$MAIL" >/dev/null
aws cloudwatch put-metric-alarm --alarm-name romax-workers-status --namespace AWS/EC2 --metric-name StatusCheckFailed \
  --dimensions Name=InstanceId,Value="$id" --statistic Maximum --period 300 --evaluation-periods 2 --threshold 1 \
  --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data breaching \
  --alarm-actions "$topic" --ok-actions "$topic"
echo "health alarm: created"

account=$(aws sts get-caller-identity --query Account --output text)
if aws budgets describe-budget --account-id "$account" --budget-name romax-monthly >/dev/null 2>&1; then
  echo "budget: already exists"
else
  notes=$(for rule in ACTUAL:50 ACTUAL:80 ACTUAL:100 FORECASTED:100; do
    printf '{"Notification":{"NotificationType":"%s","ComparisonOperator":"GREATER_THAN","Threshold":%s,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"%s"}]},' "${rule%:*}" "${rule#*:}" "$MAIL"
  done)
  aws budgets create-budget --account-id "$account" \
    --budget '{"BudgetName":"romax-monthly","BudgetLimit":{"Amount":"90","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST","CostTypes":{"IncludeCredit":false,"IncludeRefund":false}}' \
    --notifications-with-subscribers "[${notes%,}]"
  echo "budget: created (90 USD a month, warnings at 50, 80 and 100 percent)"
fi
echo "Now open the e-mail from AWS Notifications and confirm the subscription."
ROMAX

package dev.yeomoa;

@org.springframework.boot.test.context.TestConfiguration(proxyBeanMethods=false)
class CommitFaultConfiguration {
    @org.springframework.context.annotation.Bean org.springframework.transaction.PlatformTransactionManager testTransactions(javax.sql.DataSource datasource) {
        return new org.springframework.jdbc.datasource.DataSourceTransactionManager(datasource) {
            @Override protected void doCommit(org.springframework.transaction.support.DefaultTransactionStatus status) {
                super.doCommit(status); // Actual PostgreSQL commit precedes the deterministic acknowledgement fault.
                if(ApiTestSupport.CommitFaults.acknowledgementLost.compareAndSet(true,false))throw new org.springframework.transaction.TransactionSystemException("Synthetic commit acknowledgement lost");
            }
        };
    }
}
